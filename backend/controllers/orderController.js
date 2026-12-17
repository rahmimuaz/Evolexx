import PaymentProof from '../models/PaymentProof.js';
import { email as validateEmail, text } from '../utils/validation.js';
import { restoreStock } from '../services/inventory.js';
import { adminActor, movementKey, recordInventoryMovement, stockOf } from '../services/inventoryMovements.js';
import { emailHtml, safeHtml } from '../utils/validation.js';
import mongoose from 'mongoose';
import { badRequest, computeActiveVariationStock, resolveSelection } from '../utils/productSelection.js';
import Order, { computeReservationExpiry } from '../models/Order.js';
import User from '../models/userModel.js';
import ToBeShipped from '../models/ToBeShipped.js'; // Import the ToBeShipped model
import ReturnRequest from '../models/ReturnRequest.js';
import Product from '../models/Product.js';

import asyncHandler from 'express-async-handler';
import { sendEmail } from '../utils/sendEmail.js';
import { sendOrderPurchaseCapi } from '../services/metaCapi.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import {
  isBankTransferVerificationRequired,
  isExtendedFulfillmentEnabled,
  ensureToBeShippedOrderIdIndex,
  stripAdminOrderAuditFields,
  resolveFullRemainingRefundAmount,
  resolveVerifiedCollectedAmount,
  lockAndSummarizeOrderRefundState,
  attachRemainingRefundableAmounts,
} from '../utils/fulfillmentConfig.js';
import OrderIdempotency from '../models/OrderIdempotency.js';
import {
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_TTL_MS,
  STALE_LOCK_MS,
  computeOrderBaseHash,
  computeOrderRequestHash,
  ensureOrderIdempotencyIndex,
  generateClaimToken,
  isUncertainCommitError,
  parseIdempotencyKey,
} from '../utils/orderIdempotency.js';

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
  const serializedOrders = await attachRemainingRefundableAmounts(
    orders.map(order => ({
      ...order,
      orderItems: serializeOrderItems(order.orderItems)
    })),
    ReturnRequest
  );

  res.status(200).json(serializedOrders);
});

const getAdminActorId = (req) => req.admin?._id || (req.userType === 'admin' ? req.user?._id : null);

const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });

const optionalText = (value, name, max = 500) => {
  if (value === undefined || value === null || value === '') return undefined;
  return text(value, name, max);
};

const normalizeShipmentAsOrder = shipment => ({
  ...shipment,
  _id: shipment.orderId,
  shipmentId: shipment._id,
  createdAt: shipment.placedAt || shipment.createdAt,
  shippingAddress: {
    fullName: shipment.customerName,
    email: shipment.email,
    phone: shipment.mobileNumber,
    address: shipment.address,
    city: shipment.city,
    postalCode: shipment.postalCode,
  },
});

const loadOrderForReplay = async (orderId, userId) => {
  if (!orderId) return null;
  let order = await Order.findById(orderId)
    .populate('user', 'name email')
    .populate('orderItems.product')
    .lean();

  if (!order) {
    const shipment = await ToBeShipped.findOne({ orderId })
      .populate('user', 'name email')
      .populate('orderItems.product')
      .lean();
    if (shipment) order = normalizeShipmentAsOrder(shipment);
  }

  if (!order) return null;
  const ownerId = order.user?._id || order.user;
  if (String(ownerId) !== String(userId)) return null;
  return stripAdminOrderAuditFields({
    ...order,
    orderItems: serializeOrderItems(order.orderItems),
  });
};

const sendIdempotentReplay = async (res, record, userId) => {
  const replayed = await loadOrderForReplay(record?.orderId, userId);
  if (!replayed) {
    return res.status(409).json({
      message: 'An order for this checkout attempt was already processed.',
    });
  }
  res.set?.('X-Idempotent-Replayed', 'true');
  return res.status(200).json(replayed);
};

// @desc    Read-only checkout idempotency recovery lookup
// @route   GET /api/orders/idempotency/:key
// @access  Private
export const getOrderByIdempotencyKey = asyncHandler(async (req, res) => {
  const key = typeof req.params?.key === 'string' ? req.params.key.trim() : '';
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw badRequest('Invalid Idempotency-Key.');
  }

  const record = await OrderIdempotency.findOne({
    user: req.user._id,
    key,
  }).lean();

  if (!record) {
    return res.status(404).json({
      status: 'not_found',
      message: 'No matching checkout attempt found.',
    });
  }

  if (record.status === 'in_progress') {
    return res.status(202).json({
      status: 'in_progress',
      message: 'Your order is currently being processed.',
    });
  }

  const replayed = await loadOrderForReplay(record.orderId, req.user._id);
  if (!replayed) {
    return res.status(409).json({
      status: 'deleted',
      orderNumber: record.orderNumber,
      message: 'An order for this checkout attempt was already processed.',
    });
  }

  res.set?.('X-Idempotent-Replayed', 'true');
  return res.status(200).json({
    status: 'completed',
    order: replayed,
  });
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
    if (shipment) order = normalizeShipmentAsOrder(shipment);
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

  res.status(200).json(req.userType === 'admin' ? serializedOrder : stripAdminOrderAuditFields(serializedOrder));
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

  const idempotencyKey = parseIdempotencyKey(req);
  let claim = null;
  let claimToken = null;
  let requestHash = null;
  let requestBaseHash = null;

  if (idempotencyKey) {
    const indexReady = await ensureOrderIdempotencyIndex();
    if (!indexReady) {
      return res.status(503).json({
        message: 'Checkout protection is temporarily unavailable. Please try again shortly.',
      });
    }

    requestBaseHash = computeOrderBaseHash({
      shippingAddress,
      paymentMethod,
      bankTransferProof,
    });

    let intentItems = orderItems;
    if (intentItems === undefined) {
      const cartOwner = await User.findById(req.user._id).select('cart').lean();
      if (!cartOwner) throw badRequest('User not found.');
      intentItems = Array.isArray(cartOwner.cart) ? cartOwner.cart : [];
      if (!intentItems.length) {
        const existingCompleted = await OrderIdempotency.findOne({
          user: req.user._id,
          key: idempotencyKey,
          status: 'completed',
        }).lean();
        if (existingCompleted) {
          if (existingCompleted.requestBaseHash !== requestBaseHash) {
            return res.status(409).json({
              message: 'This Idempotency-Key was already used with different order details.',
            });
          }
          return await sendIdempotentReplay(res, existingCompleted, req.user._id);
        }
        throw badRequest('No items in cart.');
      }
    }

    requestHash = computeOrderRequestHash({
      shippingAddress,
      paymentMethod,
      bankTransferProof,
      items: intentItems,
    });

    claimToken = generateClaimToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

    try {
      claim = await OrderIdempotency.create({
        user: req.user._id,
        key: idempotencyKey,
        requestHash,
        requestBaseHash,
        status: 'in_progress',
        claimToken,
        lockedAt: now,
        expiresAt,
      });
    } catch (claimError) {
      if (claimError?.code !== 11000) throw claimError;

      const existing = await OrderIdempotency.findOne({
        user: req.user._id,
        key: idempotencyKey,
      }).lean();

      if (!existing) {
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'Your order is currently being processed. Please wait a moment.' });
      }
      if (existing.requestHash !== requestHash) {
        return res.status(409).json({
          message: 'This Idempotency-Key was already used with different order details.',
        });
      }
      if (existing.status === 'completed') {
        return await sendIdempotentReplay(res, existing, req.user._id);
      }

      const staleCutoff = new Date(Date.now() - STALE_LOCK_MS);
      if (existing.lockedAt && new Date(existing.lockedAt) <= staleCutoff) {
        claim = await OrderIdempotency.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'in_progress',
            lockedAt: { $lte: staleCutoff },
            requestHash,
          },
          {
            $set: {
              claimToken,
              lockedAt: new Date(),
              expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
            },
          },
          { returnDocument: 'after' }
        );
      }

      if (!claim) {
        const latest = await OrderIdempotency.findOne({
          user: req.user._id,
          key: idempotencyKey,
        }).lean();
        if (latest && latest.requestHash !== requestHash) {
          return res.status(409).json({
            message: 'This Idempotency-Key was already used with different order details.',
          });
        }
        if (latest?.status === 'completed') {
          return await sendIdempotentReplay(res, latest, req.user._id);
        }
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'Your order is currently being processed. Please wait a moment.' });
      }
    }
  }

  let order;
  let finalOrderItems;
  let finalTotalPrice;
  const session = await mongoose.startSession();
  try {
    // Reserving stock, committing the order, and fencing idempotency succeed or roll back together.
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
      if (claim && orderItems === undefined) {
        const liveHash = computeOrderRequestHash({
          shippingAddress,
          paymentMethod,
          bankTransferProof,
          items: requestedItems,
        });
        if (liveHash !== requestHash) {
          throw badRequest('Your cart changed during checkout. Please try again.');
        }
      }
      finalOrderItems = [];
      const newOrderId = new mongoose.Types.ObjectId();
      const reservationNumber = await Order.generateOrderNumber();
      let reservationIndex = -1;
      for (const item of requestedItems) {
        reservationIndex += 1;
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
        const quantityBefore = stockOf(product, selection.variation);
        // Read and update sequentially so duplicate items cannot oversell stock.
        if (selection.variation) {
          selection.variation.stock -= item.quantity;
          product.stock = computeActiveVariationStock(product.variations);
        } else {
          product.stock -= item.quantity;
        }
        product.stockRevision = (product.stockRevision || 0) + 1;
        await product.save({ session });
        await recordInventoryMovement({
          product,
          variation: selection.variation,
          previousQuantity: quantityBefore,
          resultingQuantity: quantityBefore - item.quantity,
          movementType: 'order_reservation',
          reason: 'Online order stock reservation',
          reference: { type: 'Order', id: newOrderId, number: reservationNumber, itemIndex: reservationIndex },
          actor: { type: 'user', id: user._id },
          idempotencyKey: movementKey('order_reservation', 'Order', newOrderId, product, selection.variation, reservationIndex),
        }, session);
      }
      finalTotalPrice = finalOrderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const orderNumber = reservationNumber;
      [order] = await Order.create([{
        _id: newOrderId,
        orderNumber, user: user._id, orderItems: finalOrderItems,
        shippingAddress, paymentMethod, totalPrice: finalTotalPrice,
        reserveExpiresAt: computeReservationExpiry(paymentMethod),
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
      if (claim) {
        const completion = await OrderIdempotency.updateOne(
          { _id: claim._id, status: 'in_progress', claimToken },
          {
            $set: {
              status: 'completed',
              orderId: order._id,
              orderNumber: order.orderNumber,
              completedAt: new Date(),
            },
            $unset: { claimToken: '' },
          },
          { session }
        );
        if (completion.modifiedCount !== 1) {
          const fenced = new Error('This checkout submission was superseded by a newer attempt.');
          fenced.statusCode = 409;
          fenced.idempotencyFenced = true;
          throw fenced;
        }
      }
    });
  } catch (txError) {
    if (claim) {
      let persisted = null;
      let lookupFailed = false;
      try {
        persisted = await OrderIdempotency.findById(claim._id).lean();
      } catch {
        lookupFailed = true;
      }

      if (txError?.idempotencyFenced) {
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'This checkout submission was superseded by a newer attempt.' });
      }

      if (persisted?.status === 'completed' && persisted.requestHash === requestHash) {
        return await sendIdempotentReplay(res, persisted, req.user._id);
      }

      if (
        !lookupFailed &&
        !isUncertainCommitError(txError) &&
        persisted?.status === 'in_progress' &&
        persisted?.claimToken === claimToken
      ) {
        await OrderIdempotency.deleteOne({
          _id: claim._id,
          status: 'in_progress',
          claimToken,
        }).catch(() => {});
      }
    }
    throw txError;
  } finally {
    await session.endSession();
  }
  try { invalidateMetaCatalogFeedCache(); } catch { /* Cache invalidation must not fail checkout. */ }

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

    res.status(201).json(stripAdminOrderAuditFields(serializedOrder));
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
  const reason = optionalText(req.body?.reason, 'reason', 500) || '';
  const notifyCustomer = req.body?.notifyCustomer !== false;
  if (status === 'accepted') {
    await ensureToBeShippedOrderIdIndex(ToBeShipped);
  }
  const session = await mongoose.startSession();
  let result;
  let stockChanged = false;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session).populate('orderItems.product');
      if (!order) throw badRequest('Order not found.');
      const flow = { pending: ['approved', 'accepted', 'declined', 'denied'], approved: ['accepted', 'declined', 'denied'] };
      if (!flow[order.status]?.includes(status)) throw badRequest(`Cannot change status from ${order.status} to ${status}.`);

      const requireBankVerification = isBankTransferVerificationRequired();
      if (
        requireBankVerification &&
        status === 'accepted' &&
        order.paymentMethod === 'bank_transfer' &&
        !(order.isPaid || order.paymentStatus === 'completed')
      ) {
        throw badRequest('Bank transfer payment must be verified before accepting this order.');
      }

      if (status === 'accepted') {
        const address = order.shippingAddress;
        const deleteFilter = {
          _id: order._id,
          status: order.status,
          ...(requireBankVerification && order.paymentMethod === 'bank_transfer'
            ? { $or: [{ isPaid: true }, { paymentStatus: 'completed' }] }
            : {}),
        };
        const deleted = await Order.deleteOne(deleteFilter, { session });
        if (deleted.deletedCount !== 1) {
          throw conflict('Order was already updated concurrently. Please refresh and try again.');
        }

        const isPaid = Boolean(order.isPaid || order.paymentStatus === 'completed');
        [result] = await ToBeShipped.create([{
          orderId: order._id,
          user: order.user,
          orderNumber: order.orderNumber,
          placedAt: order.createdAt,
          acceptedAt: new Date(),
          customerName: address.fullName,
          email: address.email,
          mobileNumber: address.phone,
          address: address.address,
          city: address.city,
          postalCode: address.postalCode,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          isPaid,
          paidAt: order.paidAt,
          ...(order.collectedAmount !== undefined ? { collectedAmount: order.collectedAmount } : {}),
          paymentConfirmedBy: order.paymentConfirmedBy,
          paymentReference: order.paymentReference || '',
          paymentNotes: order.paymentNotes || '',
          bankTransferProof: order.bankTransferProof,
          totalPrice: order.totalPrice,
          status: 'accepted',
          orderItems: order.orderItems.map(item => ({
            ...item.toObject(),
            product: item.product?._id || item.product,
            name: item.name || item.product?.name || 'Product',
          })),
        }], { session });
      } else if (['declined', 'denied'].includes(status)) {
        const locked = await Order.findOneAndUpdate(
          { _id: order._id, status: order.status },
          {
            $set: {
              status,
              statusReason: reason,
              verificationOverdue: false,
            },
          },
          { session, returnDocument: 'before' }
        ).populate('orderItems.product');
        if (!locked) {
          throw conflict('Order was already updated concurrently. Please refresh and try again.');
        }
        const restockResult = await restoreStock(locked, session, { movementType: 'order_declined', referenceType: 'Order', actor: adminActor(getAdminActorId(req)), reason: `Order ${status}` });
        stockChanged = Boolean(restockResult?.restored);
        const wasPaid = Boolean(locked.isPaid || locked.paymentStatus === 'completed');
        result = await Order.findByIdAndUpdate(
          locked._id,
          {
            $set: {
              stockRestored: true,
              manualReconciliationRequired: false,
              manualReconciliationReason: '',
              ...(wasPaid ? { refundRequired: true, refundRequiredAt: new Date(), refundStatus: 'required' } : {}),
            },
          },
          { session, returnDocument: 'after' }
        );
      } else {
        result = await Order.findOneAndUpdate(
          { _id: order._id, status: 'pending' },
          { $set: { status: 'approved' } },
          { session, returnDocument: 'after' }
        );
        if (!result) {
          throw conflict('Order was already updated concurrently. Please refresh and try again.');
        }
      }
    });
  } catch (err) {
    if (err?.manualReconciliation) {
      await Order.updateOne(
        { _id: req.params.id },
        {
          $set: {
            manualReconciliationRequired: true,
            manualReconciliationReason: err.message,
          },
        }
      ).catch(() => {});
      return res.status(409).json({
        message: err.message,
        manualReconciliationRequired: true,
      });
    }
    if (err?.code === 11000 || err?.codeName === 'WriteConflict' || err?.errorLabels?.includes?.('TransientTransactionError')) {
      throw conflict('Order was already updated concurrently. Please refresh and try again.');
    }
    throw err;
  } finally { await session.endSession(); }

  if (stockChanged) {
    try { invalidateMetaCatalogFeedCache(); } catch { /* Cache invalidation must not fail transition. */ }
  }
  const recipient = result?.shippingAddress?.email || result?.email;
  if (notifyCustomer && recipient) {
    sendEmail(recipient, `Order ${result.orderNumber}: ${status}`, emailHtml`<p>Your order ${result.orderNumber} is now ${status}.</p>`)
      .catch(err => console.error('Order status email failed:', err?.name || 'error'));
  }
  res.json(result);
});

export const updatePaymentStatus = asyncHandler(async (req, res) => {
  const { paymentStatus } = req.body;

  if (!['pending', 'completed', 'failed'].includes(paymentStatus)) {
    throw badRequest('Invalid payment status');
  }
  const paymentReference = optionalText(req.body?.paymentReference, 'payment reference', 120);
  const paymentNotes = optionalText(req.body?.paymentNotes, 'payment notes', 500);

  const current = await Order.findById(req.params.id).lean();
  if (!current) {
    res.status(404);
    throw new Error('Order not found');
  }
  if (current.paymentMethod === 'cod') {
    throw badRequest('COD payments can only be confirmed after delivery.');
  }
  if (['declined', 'denied'].includes(current.status)) {
    throw badRequest('Cannot update payment status for a declined order.');
  }
  if (current.paymentStatus === 'completed' || current.isPaid) {
    throw conflict('Payment has already been confirmed for this order.');
  }

  const now = new Date();
  const actorId = getAdminActorId(req);
  const setFields = {
    paymentStatus,
    isPaid: paymentStatus === 'completed',
    ...(paymentStatus === 'completed' ? {
      paidAt: now,
      collectedAmount: current.collectedAmount ?? current.totalPrice,
      ...(actorId ? { paymentConfirmedBy: actorId } : {}),
      verificationOverdue: false,
    } : {}),
    ...(paymentStatus === 'failed' ? { verificationOverdue: false } : {}),
    ...(paymentReference !== undefined ? { paymentReference } : {}),
    ...(paymentNotes !== undefined ? { paymentNotes } : {}),
  };

  const order = await Order.findOneAndUpdate(
    {
      _id: req.params.id,
      status: { $in: ['pending', 'approved'] },
      paymentMethod: 'bank_transfer',
      paymentStatus: { $ne: 'completed' },
      isPaid: { $ne: true },
    },
    { $set: setFields },
    { returnDocument: 'after' }
  )
    .populate('orderItems.product')
    .lean();

  if (!order) {
    const latest = await Order.findById(req.params.id).select('_id').lean();
    if (!latest) {
      res.status(404);
      throw new Error('Order not found');
    }
    throw conflict('Payment has already been updated concurrently.');
  }

  // Serialize order to convert Map objects to plain objects
  const serializedOrder = {
    ...order,
    orderItems: serializeOrderItems(order.orderItems)
  };

  res.status(200).json(serializedOrder);
});

// @desc    Record an admin-verified refund for a declined/denied prepaid Order
// @route   PATCH /api/orders/:id/refund
// @access  Private/Admin
export const recordOrderRefund = asyncHandler(async (req, res) => {
  if (!isExtendedFulfillmentEnabled()) {
    const err = new Error('Extended fulfillment actions are currently disabled.');
    err.statusCode = 503;
    throw err;
  }

  const refundReference = text(req.body?.refundReference, 'refund reference', 120);
  const refundNotes = optionalText(req.body?.refundNotes, 'refund notes', 500) || '';
  const actorId = getAdminActorId(req);

  const session = await mongoose.startSession();
  let updated = null;
  try {
    await session.withTransaction(async () => {
      const refundState = await lockAndSummarizeOrderRefundState({
        OrderModel: Order,
        ToBeShippedModel: ToBeShipped,
        ReturnRequestModel: ReturnRequest,
        orderId: req.params.id,
        session,
      });
      const current = refundState.orderDoc;
      if (!current) {
        const err = new Error('Order not found');
        err.statusCode = 404;
        throw err;
      }
      if (!['declined', 'denied'].includes(current.status)) {
        throw badRequest('Verified refunds on pre-dispatch orders require declined or denied status.');
      }
      if (refundState.verifiedCollected <= 0 || !current.refundRequired) {
        throw badRequest('Only prepaid orders with verified collected funds and refundRequired can record a refund.');
      }
      if (current.refundStatus === 'issued' || refundState.shipmentDoc?.refundStatus === 'issued') {
        throw conflict('A refund has already been recorded for this order.');
      }

      const refundedAmount = resolveFullRemainingRefundAmount(
        refundState.verifiedCollected,
        refundState.alreadyRefundedTotal,
        req.body?.refundedAmount
      );

      updated = await Order.findOneAndUpdate(
        {
          _id: current._id,
          status: { $in: ['declined', 'denied'] },
          refundRequired: true,
          refundStatus: { $ne: 'issued' },
        },
        {
          $set: {
            refundStatus: 'issued',
            refundedAmount,
            refundedAt: new Date(),
            ...(actorId ? { refundedBy: actorId } : {}),
            refundReference,
            refundNotes,
          },
        },
        { session, returnDocument: 'after' }
      )
        .populate('orderItems.product')
        .lean();

      if (!updated) {
        throw conflict('Refund was already recorded concurrently.');
      }
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json({
    ...updated,
    orderItems: serializeOrderItems(updated.orderItems),
  });
});

// @desc    Delete an order
// @route   DELETE /api/orders/:id
// @access  Private/Admin
export const deleteOrder = asyncHandler(async (req, res) => {
  if (String(process.env.ALLOW_ORDER_HARD_DELETE || '').toLowerCase() !== 'true') {
    const err = new Error('Destructive order deletion is disabled to preserve business and audit records. Use Decline or Cancel instead.');
    err.statusCode = 403;
    throw err;
  }

  const session = await mongoose.startSession();
  let stockChanged = false;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session);
      if (!order) throw badRequest('Order not found.');
      if (
        order.isPaid ||
        order.paymentStatus === 'completed' ||
        order.refundRequired ||
        order.refundStatus === 'issued' ||
        Boolean(order.bankTransferProof)
      ) {
        throw conflict('Orders with payments, receipts, or refund obligations cannot be deleted.');
      }
      const linkedReturn = await ReturnRequest.exists({
        $or: [{ orderId: order._id }, { orderNumber: order.orderNumber }],
      }).session(session);
      if (linkedReturn) {
        throw conflict('Orders with associated return requests cannot be deleted.');
      }
      if (!['pending', 'approved', 'declined', 'denied'].includes(order.status)) throw badRequest('Fulfilled orders cannot be deleted.');
      const restockResult = await restoreStock(order, session, { movementType: 'inventory_correction', referenceType: 'Order', actor: adminActor(getAdminActorId(req)), reason: 'Unpaid order deleted by admin' });
      stockChanged = Boolean(restockResult?.restored);
      await Order.deleteOne({ _id: order._id }, { session });
    });
  } finally { await session.endSession(); }
  if (stockChanged) {
    try { invalidateMetaCatalogFeedCache(); } catch { /* Cache invalidation must not fail delete. */ }
  }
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
  const serializedOrders = orders.map(order => stripAdminOrderAuditFields({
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
