import PaymentProof from '../models/PaymentProof.js';
import { email as validateEmail, text } from '../utils/validation.js';
import { restoreStock } from '../services/inventory.js';
import { emailHtml, safeHtml } from '../utils/validation.js';
import mongoose from 'mongoose';
import { badRequest, resolveSelection } from '../utils/productSelection.js';
import Order from '../models/Order.js';
import User from '../models/userModel.js';
import ToBeShipped from '../models/ToBeShipped.js'; // Import the ToBeShipped model
import Product from '../models/Product.js';

import asyncHandler from 'express-async-handler';
import { sendEmail } from '../utils/sendEmail.js';
import { sendOrderPurchaseCapi } from '../services/metaCapi.js';

// @desc    Get all orders (Admin)
// @route   GET /api/orders
// @access  Private/Admin
// Helper: Restore inventory when order is declined or deleted
// Helper function to serialize order items (convert Map to object)
const serializeOrderItems = (items) => {
  if (!items || !Array.isArray(items)) return [];
  return items.map(item => {
    const itemObj = item.toObject ? item.toObject() : item;
    // Serialize selectedVariation if present
    if (itemObj.selectedVariation) {
      // Preserve all selectedVariation fields
      const serializedVariation = {
        stock: itemObj.selectedVariation.stock,
        price: itemObj.selectedVariation.price,
        discountPrice: itemObj.selectedVariation.discountPrice,
        images: itemObj.selectedVariation.images || [] // Preserve images array
      };
      
      // Serialize attributes Map to object
      if (itemObj.selectedVariation.attributes) {
        const attrs = {};
        if (itemObj.selectedVariation.attributes instanceof Map) {
          for (const [key, value] of itemObj.selectedVariation.attributes.entries()) {
            attrs[key] = value;
          }
        } else {
          Object.assign(attrs, itemObj.selectedVariation.attributes);
        }
        serializedVariation.attributes = attrs;
      }
      
      itemObj.selectedVariation = serializedVariation;
    }
    return itemObj;
  });
};

export const getOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find()
    .populate('user', 'name email')
    .populate('orderItems.product') // Ensure product details are populated
    .sort({ createdAt: -1 })
    .lean(); // Use lean() to get plain objects

  // Serialize orders to convert Map objects to plain objects
  const serializedOrders = orders.map(order => ({
    ...order,
    orderItems: serializeOrderItems(order.orderItems)
  }));

  res.status(200).json(serializedOrders);
});

// @desc    Get single order by ID
// @route   GET /api/orders/:id
// @access  Private
export const getOrderById = asyncHandler(async (req, res) => {
  let order = await Order.findById(req.params.id)
    .populate('user', 'name email')
    .populate('orderItems.product') // Ensure product details are populated
    .lean(); // Use lean() to get plain objects

  // Confirmation emails retain the original order ID after acceptance moves
  // the record into ToBeShipped. Preserve that owner-protected tracking URL.
  if (!order) {
    const shipment = await ToBeShipped.findOne({ orderId: req.params.id })
      .populate('user', 'name email').populate('orderItems.product').lean();
    if (shipment) order = {
      ...shipment,
      _id: shipment.orderId,
      shipmentId: shipment._id,
      shippingAddress: { fullName: shipment.customerName, email: shipment.email, phone: shipment.mobileNumber, address: shipment.address, city: shipment.city, postalCode: shipment.postalCode },
    };
  }

  if (!order) {
    res.status(404);
    throw new Error('Order not found');
  }

  if (req.userType !== 'admin' && String(order.user?._id) !== String(req.user._id)) {
    return res.status(403).json({ message: 'Not authorized to view this order.' });
  }

  // Serialize order to convert Map objects to plain objects
  const serializedOrder = {
    ...order,
    orderItems: serializeOrderItems(order.orderItems)
  };

  res.status(200).json(serializedOrder);
});

// @desc    Create a new order
// @route   POST /api/orders
// @access  Private
export const createOrder = asyncHandler(async (req, res) => {
  const { shippingAddress, paymentMethod, bankTransferProof, orderItems } = req.body;
  if (!shippingAddress || !['cod', 'bank_transfer'].includes(paymentMethod)) {
    throw badRequest('A shipping address and supported payment method are required.');
  }
  const requiredAddressFields = ['fullName', 'email', 'address', 'city', 'postalCode', 'phone'];
  if (requiredAddressFields.some(field => typeof shippingAddress[field] !== 'string' || !shippingAddress[field].trim())) {
    throw badRequest('Please complete all shipping address fields.');
  }
  if (paymentMethod === 'bank_transfer' && (typeof bankTransferProof !== 'string' || !/^[a-f0-9]{24}$/.test(bankTransferProof))) {
    throw badRequest('Bank transfer proof is required.');
  }
  if (orderItems !== undefined && (!Array.isArray(orderItems) || orderItems.length === 0)) {
    throw badRequest('Order items must be a non-empty array.');
  }

  for (const field of requiredAddressFields) shippingAddress[field] = text(shippingAddress[field], field, 300);
  shippingAddress.email = validateEmail(shippingAddress.email);
  let order;
  let finalOrderItems;
  let finalTotalPrice;
  const session = await mongoose.startSession();
  try {
    // Reserving stock and creating the order succeed or roll back together.
    await session.withTransaction(async () => {
      const user = await User.findById(req.user._id).session(session);
      if (!user) throw badRequest('User not found.');
      // Serialize order submissions for each account and limit held stock.
      user.securityRevision = (user.securityRevision || 0) + 1;
      await user.save({ session });
      if (await Order.countDocuments({ user: user._id, status: 'pending' }).session(session) >= 3) throw badRequest('You already have three pending orders. Please contact the store.');
      const requestedItems = orderItems || user.cart;
      if (requestedItems.length > 50) throw badRequest('Too many order items.');
      if (!requestedItems.length) throw badRequest('No items in cart.');
      finalOrderItems = [];
      for (const item of requestedItems) {
        const product = await Product.findById(item.product).session(session);
        const selection = resolveSelection(product, item.selectedVariation, item.quantity);
        finalOrderItems.push({
          product: product._id,
          name: product.name,
          image: selection.selectedVariation?.images?.[0] || product.images?.[0] || '',
          quantity: item.quantity,
          price: selection.price,
          selectedVariation: selection.selectedVariation,
        });
        // Read and update sequentially so duplicate items cannot oversell stock.
        if (selection.variation) {
          selection.variation.stock -= item.quantity;
          product.stock = product.variations.reduce((sum, v) => sum + v.stock, 0);
        } else {
          product.stock -= item.quantity;
        }
        await product.save({ session });
      }
      finalTotalPrice = finalOrderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const orderNumber = await Order.generateOrderNumber();
      [order] = await Order.create([{
        orderNumber, user: user._id, orderItems: finalOrderItems,
        shippingAddress, paymentMethod, totalPrice: finalTotalPrice,
        ...(paymentMethod === 'bank_transfer' && { bankTransferProof }),
      }], { session });
      if (paymentMethod === 'bank_transfer') {
        const proof = await PaymentProof.findOneAndUpdate({ _id: bankTransferProof, owner: user._id, usedByOrder: { $exists: false } }, { $set: { usedByOrder: order._id } }, { session });
        if (!proof) throw badRequest('Receipt is missing, belongs to another account, or has already been used.');
      }
      if (!orderItems) {
        user.cart = [];
        await user.save({ session });
      }
    });
  } finally {
    await session.endSession();
  }

  const alertEmail = process.env.ALERT_EMAIL_USER || process.env.EMAIL_USER;
  if (alertEmail) {
    for (const productId of new Set(finalOrderItems.map(item => String(item.product)))) {
      Product.findById(productId).then(product => {
        if (product && product.stock > 0 && product.stock < 5) {
          return sendEmail(alertEmail, 'Low stock alert',
            emailHtml`<p>Product ${product.productId} has ${product.stock} items remaining.</p>`);
        }
      }).catch(err => console.error('Low stock notification failed:', err.message));
    }
  }

  try {
    const orderNumber = order.orderNumber;
    // Build order items HTML for emails
    const orderItemsHtml = finalOrderItems.map(item => {
      const itemName = item.name || 'Product';
      const itemQty = item.quantity;
      const itemPrice = item.price;
      const itemTotal = (itemPrice * itemQty).toLocaleString('en-LK', { minimumFractionDigits: 2 });
      let variationText = '';
      if (item.selectedVariation && item.selectedVariation.attributes) {
        const attrs = item.selectedVariation.attributes instanceof Map
          ? Object.fromEntries(item.selectedVariation.attributes.entries())
          : item.selectedVariation.attributes;
        variationText = Object.entries(attrs).map(([k, v]) => `${k}: ${v}`).join(', ');
      }
      return emailHtml`
        <tr style="background:#ffffff;">
          <td style="padding:14px 20px;border-bottom:1px solid #e8e8e8;font-size:15px;font-weight:600;color:#1a1a1a;">${itemName}${variationText ? safeHtml(emailHtml`<br><span style="font-size:12px;color:#555;font-weight:400;">${variationText}</span>`) : ''}</td>
          <td style="padding:14px 20px;border-bottom:1px solid #e8e8e8;text-align:center;font-size:14px;color:#1a1a1a;">${itemQty}</td>
          <td style="padding:14px 20px;border-bottom:1px solid #e8e8e8;text-align:right;font-size:14px;font-weight:600;color:#1a1a1a;">Rs. ${itemTotal}</td>
        </tr>`;
    }).join('');

    const siteUrl = process.env.SITE_URL || 'https://www.evolexx.lk';
    const adminEmail = process.env.ALERT_EMAIL_USER || process.env.EMAIL_USER;
    const orderDate = new Date(order.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const totalFormatted = finalTotalPrice.toLocaleString('en-LK', { minimumFractionDigits: 2 });

    // --- Admin notification email (invoice style, product first) ---
    const firstProductName = finalOrderItems[0]?.name || 'Order';
    const productSummary = finalOrderItems.length > 1
      ? `${firstProductName} + ${finalOrderItems.length - 1} more`
      : firstProductName;
    if (adminEmail) {
      sendEmail(
        adminEmail,
        `${productSummary} — Rs. ${totalFormatted} (#${orderNumber})`,
        emailHtml`<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:auto;background:#ffffff;color:#1a1a1a;">
          <div style="padding:24px 24px 16px;border-bottom:2px solid #1a1a1a;">
            <h1 style="margin:0 0 4px;font-size:22px;font-weight:700;color:#1a1a1a;">EVOLEXX</h1>
            <p style="margin:0;font-size:14px;color:#1a1a1a;">INVOICE</p>
            <p style="margin:12px 0 0;font-size:13px;color:#444;">No. ${orderNumber} · Date: ${orderDate}</p>
          </div>
          <div style="padding:20px 24px;background:#ffffff;">
            <p style="margin:0 0 8px;font-size:12px;font-weight:600;color:#333;text-transform:uppercase;">Products Ordered</p>
            <h2 style="margin:0 0 4px;font-size:18px;font-weight:700;color:#1a1a1a;">${productSummary}</h2>
            <p style="margin:0;font-size:16px;font-weight:600;color:#1a1a1a;">Rs. ${totalFormatted}</p>
          </div>
          <table style="width:100%;border-collapse:collapse;background:#ffffff;">
            <thead><tr style="background:#f0f0f0;">
              <th style="padding:12px 20px;text-align:left;font-size:12px;color:#1a1a1a;text-transform:uppercase;font-weight:600;">Product</th>
              <th style="padding:12px 20px;text-align:center;font-size:12px;color:#1a1a1a;text-transform:uppercase;font-weight:600;">Qty</th>
              <th style="padding:12px 20px;text-align:right;font-size:12px;color:#1a1a1a;text-transform:uppercase;font-weight:600;">Amount</th>
            </tr></thead>
            <tbody>${safeHtml(orderItemsHtml)}</tbody>
            <tfoot><tr style="background:#f0f0f0;">
              <td colspan="2" style="padding:14px 20px;font-weight:700;color:#1a1a1a;font-size:14px;">Total</td>
              <td style="padding:14px 20px;text-align:right;font-weight:700;color:#1a1a1a;font-size:18px;">Rs. ${totalFormatted}</td>
            </tr></tfoot>
          </table>
          <div style="padding:20px 24px;background:#ffffff;border-top:1px solid #e0e0e0;">
            <p style="margin:0 0 12px;font-size:12px;font-weight:600;color:#1a1a1a;text-transform:uppercase;">Customer Details</p>
            <table style="width:100%;border-collapse:collapse;">
              <tr><td style="padding:6px 0;color:#444;width:100px;font-size:14px;">Order ID</td><td style="padding:6px 0;font-weight:600;font-size:14px;color:#1a1a1a;">${orderNumber}</td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Date</td><td style="padding:6px 0;font-size:14px;color:#1a1a1a;">${orderDate}</td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Customer</td><td style="padding:6px 0;font-size:14px;color:#1a1a1a;">${shippingAddress.fullName}</td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Email</td><td style="padding:6px 0;font-size:14px;"><a href="mailto:${shippingAddress.email}" style="color:#1a1a1a;">${shippingAddress.email}</a></td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Phone</td><td style="padding:6px 0;font-size:14px;color:#1a1a1a;">${shippingAddress.phone}</td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Address</td><td style="padding:6px 0;font-size:14px;color:#1a1a1a;">${shippingAddress.address}, ${shippingAddress.city} ${shippingAddress.postalCode}</td></tr>
              <tr><td style="padding:6px 0;color:#444;font-size:14px;">Payment</td><td style="padding:6px 0;font-size:14px;color:#1a1a1a;">${paymentMethod.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}</td></tr>
            </table>
          </div>
        </div>`
      ).catch(err => console.error('Failed to send admin notification email:', err));
    }

    // --- Customer confirmation email ---
    sendEmail(
      order.shippingAddress.email,
      `Order Confirmed — #${orderNumber}`,
      emailHtml`<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;background:#ffffff;color:#1a1a1a;">
        <div style="padding:24px;border-bottom:2px solid #1a1a1a;">
          <h1 style="color:#1a1a1a;margin:0;font-size:22px;letter-spacing:2px;font-weight:700;">EVOLEXX</h1>
        </div>
        <div style="padding:28px 24px;">
          <h2 style="margin:0 0 8px;font-size:20px;color:#1a1a1a;">Thank you for your order!</h2>
          <p style="color:#444;margin:0 0 20px;">Hi ${shippingAddress.fullName}, your order has been placed successfully and is being processed.</p>

          <div style="background:#f5f5f5;padding:16px;border-radius:6px;margin-bottom:20px;">
            <table style="width:100%;border-collapse:collapse;">
              <tr><td style="padding:4px 0;color:#444;width:130px;">Order Number</td><td style="padding:4px 0;font-weight:600;color:#1a1a1a;">${orderNumber}</td></tr>
              <tr><td style="padding:4px 0;color:#444;">Date</td><td style="padding:4px 0;color:#1a1a1a;">${orderDate}</td></tr>
              <tr><td style="padding:4px 0;color:#444;">Payment Method</td><td style="padding:4px 0;color:#1a1a1a;">${paymentMethod.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}</td></tr>
            </table>
          </div>

          <table style="width:100%;border-collapse:collapse;margin-bottom:4px;">
            <thead><tr style="background:#f0f0f0;">
              <th style="padding:12px 20px;text-align:left;font-size:12px;color:#1a1a1a;font-weight:600;">Item</th>
              <th style="padding:12px 20px;text-align:center;font-size:12px;color:#1a1a1a;font-weight:600;">Qty</th>
              <th style="padding:12px 20px;text-align:right;font-size:12px;color:#1a1a1a;font-weight:600;">Price</th>
            </tr></thead>
            <tbody>${safeHtml(orderItemsHtml)}</tbody>
            <tfoot><tr style="background:#f0f0f0;">
              <td colspan="2" style="padding:14px 20px;font-weight:700;color:#1a1a1a;">Total</td>
              <td style="padding:14px 20px;text-align:right;font-weight:700;font-size:16px;color:#1a1a1a;">Rs. ${totalFormatted}</td>
            </tr></tfoot>
          </table>

          <div style="background:#f5f5f5;padding:16px;border-radius:6px;margin:20px 0;">
            <p style="margin:0 0 4px;font-weight:600;font-size:14px;color:#1a1a1a;">Shipping To</p>
            <p style="margin:0;color:#444;font-size:14px;line-height:1.6;">${shippingAddress.fullName}<br>${shippingAddress.address}<br>${shippingAddress.city}, ${shippingAddress.postalCode}<br>${shippingAddress.phone}</p>
          </div>

          <div style="text-align:center;margin:24px 0 16px;">
            <a href="${siteUrl}/order/${order._id}" style="display:inline-block;padding:14px 32px;background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">Track My Order</a>
          </div>

          <hr style="border:none;border-top:1px solid #e0e0e0;margin:24px 0;" />
          <p style="font-size:13px;color:#555;text-align:center;margin:0;">If you have any questions, reply to this email or contact us at ${adminEmail || 'support@evolexx.lk'}.</p>
          <p style="font-size:13px;color:#555;text-align:center;margin:8px 0 0;">Thank you for shopping with <strong>Evolexx</strong>!</p>
        </div>
      </div>`
    ).catch(err => console.error('Failed to send order confirmation email:', err));


    const populatedOrder = await Order.findById(order._id)
      .populate('user', 'name email')
      .populate('orderItems.product')
      .lean(); // Use lean() to get plain objects


    // Serialize order to convert Map objects to plain objects
    const serializedOrder = {
      ...populatedOrder,
      orderItems: serializeOrderItems(populatedOrder.orderItems)
    };

    res.status(201).json(serializedOrder);
    try {
      void sendOrderPurchaseCapi({ order: serializedOrder, req }).catch(() => {});
    } catch { /* Analytics dispatch must never affect checkout. */ }
  } catch (error) {
    console.error('Error creating order:', error);
    res.status(500);
    throw new Error('Error creating order: ' + error.message);
  }
});

// @desc    Update order status
// @route   PATCH /api/orders/:id/status
// @access  Private/Admin
export const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session).populate('orderItems.product');
      if (!order) throw badRequest('Order not found.');
      const flow = { pending: ['approved', 'accepted', 'declined', 'denied'], approved: ['accepted', 'declined', 'denied'] };
      if (!flow[order.status]?.includes(status)) throw badRequest(`Cannot change status from ${order.status} to ${status}.`);
      if (['declined', 'denied'].includes(status)) await restoreStock(order, session);
      if (status === 'accepted') {
        const address = order.shippingAddress;
        [result] = await ToBeShipped.create([{
          orderId: order._id, user: order.user, orderNumber: order.orderNumber,
          customerName: address.fullName, email: address.email, mobileNumber: address.phone,
          address: address.address, city: address.city, postalCode: address.postalCode,
          paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus,
          bankTransferProof: order.bankTransferProof, totalPrice: order.totalPrice, status: 'accepted',
          orderItems: order.orderItems.map(item => ({ ...item.toObject(), product: item.product?._id || item.product, name: item.name || item.product?.name || 'Product' })),
        }], { session });
        await Order.deleteOne({ _id: order._id }, { session });
      } else {
        order.status = status;
        await order.save({ session });
        result = order;
      }
    });
  } finally { await session.endSession(); }
  const recipient = result.shippingAddress?.email || result.email;
  if (recipient) await sendEmail(recipient, `Order ${result.orderNumber}: ${status}`, emailHtml`<p>Your order ${result.orderNumber} is now ${status}.</p>`);
  res.json(result);
});

export const updatePaymentStatus = asyncHandler(async (req, res) => {
  const { paymentStatus } = req.body;

  if (!['pending', 'completed', 'failed'].includes(paymentStatus)) {
    res.status(400);
    throw new Error('Invalid payment status');
  }

  const order = await Order.findByIdAndUpdate(
    req.params.id,
    { paymentStatus },
    { returnDocument: 'after' }
  )
    .populate('orderItems.product')
    .lean(); // Use lean() to get plain objects

  if (!order) {
    res.status(404);
    throw new Error('Order not found');
  }

  // Serialize order to convert Map objects to plain objects
  const serializedOrder = {
    ...order,
    orderItems: serializeOrderItems(order.orderItems)
  };

  res.status(200).json(serializedOrder);
});

// @desc    Delete an order
// @route   DELETE /api/orders/:id
// @access  Private/Admin
export const deleteOrder = asyncHandler(async (req, res) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session);
      if (!order) throw badRequest('Order not found.');
      if (!['pending', 'approved', 'declined', 'denied'].includes(order.status)) throw badRequest('Fulfilled orders cannot be deleted.');
      await restoreStock(order, session);
      await Order.deleteOne({ _id: order._id }, { session });
    });
  } finally { await session.endSession(); }
  res.json({ message: 'Order deleted successfully' });
});

// @desc    Get logged in user's orders
// @route   GET /api/orders/myorders
// @access  Private
export const getMyOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({ user: req.user._id })
    .populate('orderItems.product')
    .lean(); // Use lean() to get plain objects

  // Serialize orders to convert Map objects to plain objects
  const serializedOrders = orders.map(order => ({
    ...order,
    orderItems: serializeOrderItems(order.orderItems)
  }));

  res.status(200).json(serializedOrders);
});

// @desc    Get orders from 'ToBeShipped' collection (Admin) - **This function is now redundant as logic is in toBeShippedRoutes.js**
// @route   GET /api/tobeshipped/list (Moved to toBeShippedRoutes)
// @access  Private/Admin
// export const getToBeShippedOrders = asyncHandler(async (req, res) => { /* ... */ });

// @desc    Test route to create order with bank transfer proof
// @route   POST /api/orders/test-bank-transfer
// @access  Private/Admin
