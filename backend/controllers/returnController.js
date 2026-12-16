import mongoose from 'mongoose';
import { badRequest } from '../utils/productSelection.js';
import { validateReturnItems } from '../utils/returns.js';
import ReturnRequest from '../models/ReturnRequest.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import asyncHandler from 'express-async-handler';

// @desc    Create a return request (client)
// @route   POST /api/returns
// @access  Private (user)
export const createReturnRequest = asyncHandler(async (req, res) => {
  if (req.userType !== 'user') return res.status(403).json({ message: 'Customer account required.' });
  const { orderId, toBeShippedId, orderType, items, reason, description = '' } = req.body;
  if (!['Order', 'ToBeShipped'].includes(orderType)) throw badRequest('Invalid order type.');
  if (!['defective', 'wrong_item', 'changed_mind', 'not_as_described', 'other'].includes(reason)) throw badRequest('Invalid return reason.');
  if (typeof description !== 'string' || description.length > 2000) throw badRequest('Description must be at most 2000 characters.');
  const Model = orderType === 'Order' ? Order : ToBeShipped;
  const reference = orderType === 'Order' ? { orderId } : { toBeShippedId };
  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      // A write on the parent serializes simultaneous refund claims.
      const order = await Model.findOneAndUpdate({ _id: orderType === 'Order' ? orderId : toBeShippedId, user: req.user._id, status: 'delivered' }, { $inc: { securityRevision: 1 } }, { returnDocument: 'after', session }).populate('orderItems.product');
      if (!order) throw badRequest('Delivered order not found.');
      const previous = await ReturnRequest.find({ ...reference, status: { $in: ['pending', 'approved', 'received', 'refunded'] } }).session(session);
      const returnItems = validateReturnItems(order.orderItems, items, previous);
      [created] = await ReturnRequest.create([{ ...reference, orderType, user: req.user._id, orderNumber: order.orderNumber, items: returnItems, reason, description, totalRefundAmount: Math.round(returnItems.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100 }], { session });
    });
  } finally { await session.endSession(); }
  res.status(201).json(created);
});

// @desc    Get my return requests (client)
// @route   GET /api/returns/my
// @access  Private (user)
export const getMyReturns = asyncHandler(async (req, res) => {
  if (req.userType === 'admin') {
    res.status(403);
    throw new Error('Use admin endpoints for admin access.');
  }

  const returns = await ReturnRequest.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .populate('items.product', 'name images');
  res.json(returns);
});

// @desc    Get return by ID (client - own only)
// @route   GET /api/returns/:id
// @access  Private (user)
export const getReturnById = asyncHandler(async (req, res) => {
  const ret = await ReturnRequest.findById(req.params.id).populate('items.product', 'name images');
  if (!ret) {
    res.status(404);
    throw new Error('Return request not found.');
  }
  if (req.userType === 'user' && ret.user.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized to view this return.');
  }
  res.json(ret);
});

// @desc    Get all return requests (admin)
// @route   GET /api/returns/admin/list
// @access  Private (admin)
export const getAdminReturns = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = {};
  if (status) filter.status = status;
  const returns = await ReturnRequest.find(filter)
    .sort({ createdAt: -1 })
    .populate('user', 'name email')
    .populate('items.product', 'name images');
  res.json(returns);
});

// @desc    Update return status (admin)
// @route   PATCH /api/returns/admin/:id/status
// @access  Private (admin)
export const updateReturnStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  const validStatuses = ['approved', 'rejected', 'received', 'refunded'];
  if (!status || !validStatuses.includes(status)) {
    res.status(400);
    throw new Error('Valid status required: approved, rejected, received, refunded.');
  }

  const ret = await ReturnRequest.findById(req.params.id);
  if (!ret) {
    res.status(404);
    throw new Error('Return request not found.');
  }

  const flow = { pending: ['approved', 'rejected'], approved: ['received'], received: ['refunded'] };
  const allowed = flow[ret.status];
  if (!allowed || !allowed.includes(status)) {
    res.status(400);
    throw new Error(`Cannot change status from ${ret.status} to ${status}.`);
  }

  const updateSet = status === 'refunded' ? { status, refundedAt: new Date() } : { status };
  const updated = await ReturnRequest.updateOne({ _id: ret._id, status: ret.status }, { $set: updateSet });
  if (!updated.modifiedCount) return res.status(409).json({ message: 'Return changed; refresh and try again.' });

  const populated = await ReturnRequest.findById(ret._id)
    .populate('user', 'name email')
    .populate('items.product', 'name images');
  res.json(populated);
});
