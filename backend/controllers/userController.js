import { badRequest, resolveSelection, sameAttributes, validateQuantity } from '../utils/productSelection.js';
import asyncHandler from 'express-async-handler';
import User from '../models/userModel.js';
import Product from '../models/Product.js';
import { OAuth2Client } from 'google-auth-library';
import generateToken from '../utils/generateToken.js';

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// @desc    Auth user & get token
// @route   POST /api/users/login
// @access  Public
const authUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email });

  if (user && (await user.matchPassword(password))) {
    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      token: generateToken(user._id),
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
  const { name, email, password } = req.body;

  const userExists = await User.findOne({ email });

  if (userExists) {
    res.status(400);
    throw new Error('User already exists');
  }

  const user = await User.create({
    name,
    email,
    password,
  });

  if (user) {
    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      token: generateToken(user._id),
    });
  } else {
    res.status(400);
    throw new Error('Invalid user data');
  }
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
    const { sub, email, name } = payload;

    let user = await User.findOne({ email });
    if (!user) {
      user = await User.create({
        name,
        email,
        googleId: sub,
        password: Math.random().toString(36),
      });
    }

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      token: generateToken(user._id),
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
