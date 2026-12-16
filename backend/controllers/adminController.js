// controllers/adminController.js
import { issueSession } from '../services/sessions.js';
import { sendChallenge, verifyChallenge } from '../services/challenges.js';
import { getAdminAnalyticsOverview, getGa4FullDashboard } from '../services/adminAnalytics.js';
import { email as validateEmail, password as validatePassword, text, loginPassword } from '../utils/validation.js';
import { getFulfillmentCapabilities } from '../utils/fulfillmentConfig.js';
import Admin from '../models/Admin.js';

/**
 * @desc Admin login function
 * @route POST /api/admin/login
 * @access Public
 */
export const loginAdmin = async (req, res) => {
  let email, password;
  try { email = validateEmail(req.body.email); password = loginPassword(req.body.password); }
  catch (error) { return res.status(400).json({ message: error.message }); }


  // Basic request body validation
  if (!email || !password) {
    return res.status(400).json({ message: 'Please enter both email and password.' });
  }

  try {
    // Find admin by email
    const admin = await Admin.findOne({ email: email.toLowerCase() });

    if (!admin) {
      return res.status(401).json({ message: 'Invalid credentials.' });
    }

    // Check if admin is active
    if (!admin.isActive) {
      return res.status(401).json({ message: 'Account is deactivated. Please contact support.' });
    }

    // Compare the provided password with the hashed password
    const isMatch = await admin.comparePassword(password);

    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials.' });
    }

    if (!req.body.challengeId || !req.body.code) {
      const challengeId = await sendChallenge(admin, 'admin-login');
      return res.json({ requiresOtp: true, challengeId, message: 'Enter the verification code sent to your email.' });
    }
    await verifyChallenge(req.body.challengeId, req.body.code, admin._id, 'admin-login');
    admin.lastLogin = new Date();
    await admin.save();
    const token = await issueSession(res, admin, 'admin');

    // Send success response with token and admin info
    res.status(200).json({
      message: 'Login successful!',
      token,
      user: {
        id: admin._id,
        email: admin.email,
        username: admin.username,
        role: admin.role
      }
    });

  } catch (error) {
    console.error('Error during admin login:', error);
    res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Login unavailable.' });
  }
};

/**
 * @desc Register new admin
 * @route POST /api/admin/register
 * @access Private/Admin
 */
export const registerAdmin = async (req, res) => {
  let username, email, password;
  try { username = text(req.body.username, 'username', 100); email = validateEmail(req.body.email); password = validatePassword(req.body.password); }
  catch (error) { return res.status(400).json({ message: error.message }); }

  // Basic request body validation
  if (!username || !email || !password) {
    return res.status(400).json({ message: 'Please enter all fields: username, email, and password.' });
  }

  try {
    // Check if admin with this email already exists
    const existingAdmin = await Admin.findOne({ email: email.toLowerCase() });
    if (existingAdmin) {
      return res.status(400).json({ message: 'Admin with this email already exists.' });
    }

    // Check if admin with this username already exists
    const existingUsername = await Admin.findOne({ username });
    if (existingUsername) {
      return res.status(400).json({ message: 'Admin with this username already exists.' });
    }

    // Create new admin (password will be hashed automatically by the pre-save hook)
    const newAdmin = new Admin({
      username,
      email: email.toLowerCase(),
      password,
      role: 'admin'
    });

    await newAdmin.save();

    res.status(201).json({
      message: 'Admin registered successfully!',
      user: newAdmin.toJSON(),
    });

  } catch (error) {
    console.error('Error during admin registration:', error);
    
    // Handle mongoose validation errors
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({ message: messages.join(', ') });
    }
    
    // Handle duplicate key errors
    if (error.code === 11000) {
      const field = Object.keys(error.keyValue)[0];
      return res.status(400).json({ message: `${field.charAt(0).toUpperCase() + field.slice(1)} already exists.` });
    }
    
    res.status(500).json({ message: 'Server error during registration process.' });
  }
};

/**
 * @desc Verify admin token
 * @route GET /api/admin/verify-token
 * @access Private
 */
export const verifyToken = async (req, res) => {
  try {
    // The token is already verified by the auth middleware
    // We just need to return the admin info
    const admin = await Admin.findById(req.admin.id).select('-password');
    
    if (!admin) {
      return res.status(401).json({ message: 'Admin not found.' });
    }
    
    res.status(200).json({
      message: 'Token is valid',
      user: {
        id: admin._id,
        email: admin.email,
        username: admin.username,
        role: admin.role
      },
      fulfillmentCapabilities: getFulfillmentCapabilities(),
    });
  } catch (error) {
    console.error('Error verifying token:', error);
    res.status(500).json({ message: 'Server error during token verification.' });
  }
};

export const getAdminAnalytics = async (req, res) => {
  try {
    const data = await getAdminAnalyticsOverview(req.query.range || '30d');
    res.status(200).json(data);
  } catch (error) {
    res.status(error.statusCode || 500).json({
      message: error.statusCode ? error.message : 'Unable to load analytics overview.',
    });
  }
};

export const getAdminGa4Dashboard = async (req, res) => {
  try {
    const data = await getGa4FullDashboard(req.query.range || '30d', {
      skipCache: req.query.refresh === '1',
    });
    res.status(200).json(data);
  } catch (error) {
    res.status(error.statusCode || 500).json({
      message: error.statusCode ? error.message : 'Unable to load Google Analytics dashboard.',
    });
  }
};

export const getFulfillmentConfig = (req, res) => {
  res.status(200).json(getFulfillmentCapabilities());
};
