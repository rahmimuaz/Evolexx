import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import LocalSale from '../models/LocalSale.js';
import Product from '../models/Product.js';
import asyncHandler from 'express-async-handler';
import QRCode from 'qrcode';
import { badRequest, resolveSelection } from '../utils/productSelection.js';
import { text, money, email } from '../utils/validation.js';
const invoiceUrl = sale => `${process.env.CLIENT_URL || 'http://localhost:3000'}/invoice/${sale._id}?token=${sale.shareToken}`;
export const createLocalSale = asyncHandler(async (req, res) => {
  const { items, paymentMethod = 'cash' } = req.body;
  if (!Array.isArray(items) || !items.length || items.length > 50) throw badRequest('Select 1–50 items.');
  const customerName = text(req.body.customerName, 'customer name', 100);
  const customerPhone = text(req.body.customerPhone, 'phone', 40);
  const customerEmail = req.body.customerEmail ? email(req.body.customerEmail) : '';
  const customerAddress = req.body.customerAddress ? text(req.body.customerAddress, 'address', 500) : '';
  const notes = req.body.notes ? text(req.body.notes, 'notes', 2000) : '';
  const tax = money(req.body.tax ?? 0), discount = money(req.body.discount ?? 0);
  const session = await mongoose.startSession();
  let sale;
  try {
    await session.withTransaction(async () => {
      const validated = [];
      for (const item of items) {
        const product = await Product.findById(item.product).session(session);
        const selection = resolveSelection(product, item.selectedVariation, item.quantity);
        // Staff may set a sale price, but totals and inventory are server controlled.
        const unitPrice = money(item.unitPrice);
        validated.push({ product: product._id, productName: product.name, quantity: item.quantity, unitPrice, totalPrice: money(unitPrice * item.quantity), selectedVariation: selection.selectedVariation });
        if (selection.variation) {
          selection.variation.stock -= item.quantity;
          product.stock = product.variations.reduce((sum, v) => sum + v.stock, 0);
        } else product.stock -= item.quantity;
        await product.save({ session });
      }
      const subtotal = money(validated.reduce((sum, item) => sum + item.totalPrice, 0));
      const totalAmount = money(subtotal + tax - discount);
      [sale] = await LocalSale.create([{ customerName, customerPhone, customerEmail, customerAddress, notes, items: validated, subtotal, tax, discount, totalAmount, paymentMethod, createdBy: req.admin._id, shareToken: randomBytes(32).toString('hex') }], { session });
      sale.qrCodeUrl = await QRCode.toDataURL(invoiceUrl(sale));
      await sale.save({ session });
    });
  } finally { await session.endSession(); }
  res.status(201).json(sale);
});
export const getLocalSales = asyncHandler(async (req, res) => {
  res.json(await LocalSale.find().select('+shareToken').populate('items.product', 'name images').populate('createdBy', 'email').sort({ createdAt: -1 }).lean());
});
export const getLocalSaleById = asyncHandler(async (req, res) => {
  const token = req.query.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.status(404).json({ message: 'Invoice not found.' });
  const sale = await LocalSale.findOne({ _id: req.params.id, shareToken: token }).lean();
  if (!sale) return res.status(404).json({ message: 'Invoice not found.' });
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  // A share link grants access only to invoice details, never internal notes or contacts.
  const { _id, invoiceNumber, saleDate, customerName, items, subtotal, tax, discount, totalAmount, paymentMethod } = sale;
  res.json({ _id, invoiceNumber, saleDate, customerName, items, subtotal, tax, discount, totalAmount, paymentMethod });
});
export const rotateInvoiceLink = asyncHandler(async (req, res) => {
  const sale = await LocalSale.findById(req.params.id).select('+shareToken');
  if (!sale) return res.status(404).json({ message: 'Invoice not found.' });
  sale.shareToken = randomBytes(32).toString('hex');
  sale.qrCodeUrl = await QRCode.toDataURL(invoiceUrl(sale));
  await sale.save();
  res.json(sale);
});
export const deleteLocalSale = asyncHandler(async (req, res) => {
  const deleted = await LocalSale.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Sale not found.' });
  res.json({ message: 'Local sale deleted successfully' });
});
