import { badRequest, resolveSelection, sameAttributes, validateQuantity } from '../utils/productSelection.js';
import asyncHandler from 'express-async-handler';
import User from '../models/userModel.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import MetaCapiEvent from '../models/MetaCapiEvent.js';
import { OAuth2Client } from 'google-auth-library';
import { issueSession } from '../services/sessions.js';
import { sendChallenge, verifyChallenge } from '../services/challenges.js';
import { email as validateEmail, password as validatePassword, text, loginPassword } from '../utils/validation.js';

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const serializeMarketingConsent = (user) => (
  user?.marketingConsent?.status
    ? { status: user.marketingConsent.status, updatedAt: user.marketingConsent.updatedAt }
    : undefined
);

// @desc    Auth user & get token
// @route   POST /api/users/login
// @access  Public
const authUser = asyncHandler(async (req, res) => {
  const email = validateEmail(req.body.email);
  const password = loginPassword(req.body.password);

  const user = await User.findOne({ email });

  if (user && (await user.matchPassword(password))) {
    if (!user.emailVerified) {
      const challengeId = await sendChallenge(user, 'verify-email');
      return res.json({ requiresVerification: true, challengeId });
    }
    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      token: await issueSession(res, user, 'user'),
      ...(user.marketingConsent?.status ? { marketingConsent: serializeMarketingConsent(user) } : {}),
    });
  } else {
    res.status(401);
    throw new Error('Invalid email or password');
  }
});

// @desc    Register a new user
// @route   POST /api/users
// @access  Public
const registerUser = asyncHandler(async (req, res) => {
  const name = text(req.body.name, 'name', 100);
  const email = validateEmail(req.body.email);
  const password = validatePassword(req.body.password);
  let user = await User.findOne({ email });
  if (user?.emailVerified) throw badRequest('Unable to register this account. Try signing in.');
  if (user && !(await user.matchPassword(password))) throw badRequest('Unable to register this account.');
  if (!user) user = await User.create({ name, email, password });
  const challengeId = await sendChallenge(user, 'verify-email');
  res.status(201).json({ requiresVerification: true, challengeId, message: 'Enter the code sent to your email.' });
});

export const verifyEmail = asyncHandler(async (req, res) => {
  const email = validateEmail(req.body.email);
  const user = await User.findOne({ email });
  if (!user) throw badRequest('Invalid verification request.');
  await verifyChallenge(req.body.challengeId, req.body.code, user._id, 'verify-email');
  user.emailVerified = true;
  await user.save();
  res.json({
    _id: user._id,
    name: user.name,
    email: user.email,
    token: await issueSession(res, user, 'user'),
    ...(user.marketingConsent?.status ? { marketingConsent: serializeMarketingConsent(user) } : {}),
  });
});

export const getMe = (req, res) => res.json({
  _id: req.user._id,
  name: req.user.name,
  email: req.user.email,
  token: 'user-session',
  ...(req.user.marketingConsent?.status ? { marketingConsent: serializeMarketingConsent(req.user) } : {}),
});

// @desc    Persist authenticated user's marketing preference for CAPI withdrawal enforcement
// @route   PUT /api/users/marketing-preference
// @access  Private
export const updateMarketingPreference = asyncHandler(async (req, res) => {
  const status = req.body?.status;
  if (!['granted', 'denied'].includes(status)) {
    throw badRequest('Marketing preference status must be granted or denied.');
  }
  const updatedAt = new Date();
  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { marketingConsent: { status, updatedAt } } },
    { returnDocument: 'after' },
  );
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }
  if (status === 'denied') {
    const [orders, shipments] = await Promise.all([
      Order.find({ user: req.user._id }).select('_id').lean(),
      ToBeShipped.find({ user: req.user._id }).select('orderId').lean(),
    ]);
    const orderIdMap = new Map();
    if (Array.isArray(orders)) {
      for (const o of orders) {
        if (o?._id) orderIdMap.set(String(o._id), o._id);
      }
    }
    if (Array.isArray(shipments)) {
      for (const s of shipments) {
        if (s?.orderId) orderIdMap.set(String(s.orderId), s.orderId);
      }
    }
    const orderIds = Array.from(orderIdMap.values());
    if (orderIds.length > 0) {
      await MetaCapiEvent.updateMany(
        { orderId: { $in: orderIds }, status: 'pending' },
        { $set: { status: 'failed', lastErrorCode: 'marketing_withdrawn' } },
      );
    }
  }
  res.status(200).json({ status, updatedAt });
});

const serializeCart = async userId => {
  const user = await User.findById(userId).populate('cart.product');
  return user.cart.map(item => item.toObject({ flattenMaps: true }));
};

const addToCart = asyncHandler(async (req, res) => {
  const { productId, quantity, selectedVariation } = req.body;
  const user = await User.findById(req.user._id);
  if (!user) throw badRequest('User not found.');
  const product = await Product.findById(productId);
  const selection = resolveSelection(product, selectedVariation, quantity);
  const existing = user.cart.find(item => String(item.product) === String(productId) &&
    sameAttributes(item.selectedVariation?.attributes, selection.selectedVariation?.attributes));
  if (existing) {
    resolveSelection(product, selection.selectedVariation, existing.quantity + quantity);
    existing.quantity += quantity;
    existing.selectedVariation = selection.selectedVariation;
  } else {
    user.cart.push({ product: productId, quantity, selectedVariation: selection.selectedVariation });
  }
  await user.save();
  res.json(await serializeCart(user._id));
});

const updateCartItemQuantity = asyncHandler(async (req, res) => {
  const { cartItemId, quantity } = req.body;
  validateQuantity(quantity);
  const user = await User.findById(req.user._id);
  const item = cartItemId && user?.cart.id(cartItemId);
  if (!item) return res.status(404).json({ message: 'Cart item not found.' });
  const product = await Product.findById(item.product);
  const selection = resolveSelection(product, item.selectedVariation, quantity);
  item.quantity = quantity;
  item.selectedVariation = selection.selectedVariation;
  await user.save();
  res.json(await serializeCart(user._id));
});

const removeFromUserCart = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  const item = user?.cart.id(req.params.cartItemId);
  if (!item) return res.status(404).json({ message: 'Cart item not found.' });
  user.cart.pull(item._id);
  await user.save();
  res.json(await serializeCart(user._id));
});

const getUserCart = asyncHandler(async (req, res) => {
  res.json(await serializeCart(req.user._id));
});

// @desc    Clear user's entire cart
// @route   DELETE /api/users/cart
// @access  Private
const clearUserCart = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);

  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  user.cart = [];
  await user.save();

  res.status(200).json({ message: 'Cart cleared successfully' });
});

// @desc    Google login
// @route   POST /api/users/google-login
// @access  Public
export const googleLogin = async (req, res) => {
  const { token } = req.body;
  try {
    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload.email_verified || !payload.sub) throw new Error('Unverified Google account');
    const { sub, name } = payload;
    const email = validateEmail(payload.email);

    let user = await User.findOne({ email });
    if (!user) {
      user = await User.create({
        name,
        email,
        googleId: sub,
        emailVerified: true,
        password: (await import('node:crypto')).randomBytes(32).toString('hex'),
      });
    }

    if (user.googleId && user.googleId !== sub) throw new Error('Account mismatch');
    if (!user.emailVerified) user.password = (await import('node:crypto')).randomBytes(32).toString('hex');
    user.googleId = sub;
    user.emailVerified = true;
    await user.save();

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      token: await issueSession(res, user, 'user'),
      ...(user.marketingConsent?.status ? { marketingConsent: serializeMarketingConsent(user) } : {}),
    });
  } catch (err) {
    res.status(401).json({ message: 'Google login failed' });
  }
};

// @desc    Get all users (Admin)
// @route   GET /api/admin/users
// @access  Private/Admin
export const getAllUsers = asyncHandler(async (req, res) => {
  const users = await User.find().select('-password');
  res.status(200).json(users);
});

// @desc    Delete a user and their reviews (Admin)
// @route   DELETE /api/admin/users/:id
// @access  Private/Admin
export const deleteUser = asyncHandler(async (req, res) => {
  const userId = req.params.id;

  // Step 1: Delete the user
  const user = await User.findByIdAndDelete(userId);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  // Step 2: Remove this user's reviews from all products
  const products = await Product.find({ 'reviews.user': userId });

  for (const product of products) {
    product.reviews = product.reviews.filter(
      (r) => r.user.toString() !== userId.toString()
    );

    product.numReviews = product.reviews.length;
    product.rating =
      product.numReviews > 0
        ? product.reviews.reduce((acc, r) => acc + r.rating, 0) / product.numReviews
        : 0;

    await product.save();
  }

  res.status(200).json({ message: 'User and associated reviews deleted successfully' });
});

export {
  authUser,
  registerUser,
  addToCart,
  updateCartItemQuantity,
  removeFromUserCart,
  getUserCart,
  clearUserCart,
};
