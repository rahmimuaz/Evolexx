import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || '1b_test_jwt_secret_value_long';
process.env.ORDER_PROXY_SECRET = process.env.ORDER_PROXY_SECRET || '1b_test_proxy_secret_value_long';

import app from '../app.js';
import Admin from '../models/Admin.js';
import Session from '../models/Session.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import { tokenHash } from '../services/sessions.js';
import { runCategoryMigration } from '../services/categoryMigration.js';

let replSet;
let adminCookie;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Category.createIndexes();

  const admin = await Admin.create({
    username: 'catadmin',
    email: 'catadmin@evolexx.lk',
    password: 'hashed_password_placeholder',
    role: 'super_admin',
    isActive: true,
  });

  const rawToken = crypto.randomBytes(32).toString('hex');
  await Session.create({
    tokenHash: tokenHash(rawToken),
    kind: 'admin',
    actor: admin._id,
    expiresAt: new Date(Date.now() + 3600_000),
  });
  adminCookie = `evolexx_admin=${rawToken}`;
});

after(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

test('Category admin CRUD validates hierarchy, prevents duplicate slugs, blocks referenced deletion, and preserves products on status change', async () => {
  // Unauthenticated admin request rejected
  const unauth = await request(app).get('/api/categories/admin');
  assert.equal(unauth.status, 401);

  // Create main category
  const mainRes = await request(app)
    .post('/api/categories/admin')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ name: 'Test Audio', slug: 'test-audio', displayOrder: 1 });
  assert.equal(mainRes.status, 201);
  const mainId = mainRes.body._id;

  // Duplicate slug rejected
  const dupSlug = await request(app)
    .post('/api/categories/admin')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ name: 'Duplicate Audio', slug: 'test-audio' });
  assert.equal(dupSlug.status, 409);

  // Create subcategory
  const subRes = await request(app)
    .post('/api/categories/admin')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ name: 'Test Earbuds', slug: 'test-earbuds', parent: mainId });
  assert.equal(subRes.status, 201);
  assert.equal(subRes.body.level, 1);
  const subId = subRes.body._id;

  // 3-level nesting rejected
  const level3 = await request(app)
    .post('/api/categories/admin')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ name: 'Deep Nest', parent: subId });
  assert.equal(level3.status, 400);

  // Empty categories hidden from default public navigation
  const publicEmpty = await request(app).get('/api/categories');
  assert.equal(publicEmpty.status, 200);
  assert.equal(publicEmpty.body.some((c) => c.slug === 'test-audio'), false);

  // Link a product to Test Earbuds
  const prod = await Product.create({
    name: 'Test Wireless Buds',
    category: 'Mobile Accessories',
    mainCategory: mainId,
    subcategory: subId,
    brand: 'Anker',
    price: 12000,
    stock: 4,
    description: 'Test buds',
    details: { brand: 'Anker' },
    images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
  });

  // Public navigation now includes Test Audio -> Test Earbuds
  const publicVisible = await request(app).get('/api/categories');
  assert.equal(publicVisible.status, 200);
  const foundMain = publicVisible.body.find((c) => c.slug === 'test-audio');
  assert.ok(foundMain);
  assert.equal(foundMain.subcategories.length, 1);
  assert.equal(foundMain.subcategories[0].slug, 'test-earbuds');

  // Cannot delete referenced main or subcategory
  const delMain = await request(app)
    .delete(`/api/categories/admin/${mainId}`)
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001');
  assert.equal(delMain.status, 409);

  const delSub = await request(app)
    .delete(`/api/categories/admin/${subId}`)
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001');
  assert.equal(delSub.status, 409);

  // Deactivating category does NOT deactivate or delete associated products
  const deact = await request(app)
    .patch(`/api/categories/admin/${subId}/status`)
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ isActive: false });
  assert.equal(deact.status, 200);

  const prodAfter = await Product.findById(prod._id).lean();
  assert.equal(prodAfter.isActive, true);
  assert.equal(prodAfter.status, 'active');

  await Product.deleteOne({ _id: prod._id });
  await Category.deleteMany({ _id: { $in: [subId, mainId] } });
});

test('Migration utility is dry-run-first, idempotent, corrects Q20i, and preserves backward-compatible queries', async () => {
  await Category.deleteMany({});
  await Product.deleteMany({});

  const q20i = await Product.create({
    name: 'Anker Soundcore Q20i',
    productCode: 'EVX-ANKER-0007',
    category: 'Mobile Accessories',
    price: 18500,
    stock: 3,
    description: 'Headphones',
    details: { brand: 'Anker', type: 'True Wireless', noiseCancellation: 'Active' },
    images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
  });

  const phone = await Product.create({
    name: 'Apple iPhone 15',
    productCode: 'EVX-APPLE-0003',
    category: 'Electronics',
    price: 250000,
    stock: 2,
    description: 'Phone',
    details: { brand: 'Apple', ram: '6GB', operatingSystem: 'iOS', screenSize: '6.1"' },
    images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
  });

  // Dry run makes zero writes
  const dry = await runCategoryMigration({ dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.plannedProductCount, 2);
  assert.equal(dry.updatedProducts, 0);
  assert.equal(await Category.countDocuments({}), 0);

  // Apply migration
  const applied = await runCategoryMigration({ dryRun: false });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.updatedProducts, 2);
  assert.equal(applied.categoryCount, 22); // 6 main + 16 subcategories

  // Re-running is idempotent (0 updates)
  const second = await runCategoryMigration({ dryRun: false });
  assert.equal(second.plannedProductCount, 0);
  assert.equal(second.updatedProducts, 0);

  // Verify Q20i mapping and Over-Ear correction; phone condition is NOT invented
  const q20iAfter = await Product.findById(q20i._id).lean();
  const phoneAfter = await Product.findById(phone._id).lean();
  assert.equal(q20iAfter.details.type, 'Over-Ear');
  assert.equal(q20iAfter.brand, 'Anker');
  assert.equal(phoneAfter.condition, '');
  assert.equal(phoneAfter.productCode, 'EVX-APPLE-0003');

  // Migrated Q20i is returned by /api/products/category/headphones and NOT by legacy Mobile Accessories fallback
  const headphonesRes = await request(app).get('/api/products/category/headphones');
  assert.equal(headphonesRes.status, 200);
  assert.equal(headphonesRes.body.some((p) => p.productCode === 'EVX-ANKER-0007'), true);

  const legacyMobAcc = await request(app).get('/api/products/category/Mobile%20Accessories');
  assert.equal(legacyMobAcc.status, 200);
  assert.equal(legacyMobAcc.body.some((p) => p.productCode === 'EVX-ANKER-0007'), false);

  // Normalized filtering works
  const filtered = await request(app).get('/api/products/category/headphones?brand=Anker&spec_type=Over-Ear');
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.length, 1);

  // Unmigrated product still works via legacy fallback
  const unmigrated = await Product.create({
    name: 'Legacy Cable',
    productCode: 'EVX-LEG-0001',
    category: 'Mobile Accessories',
    price: 1500,
    stock: 10,
    description: 'Legacy',
    details: { brand: 'Anker', length: '1m', compatibility: 'iOS' },
    images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
  });
  const legacyCheck = await request(app).get('/api/products/category/Mobile%20Accessories');
  assert.equal(legacyCheck.status, 200);
  assert.equal(legacyCheck.body.some((p) => p._id === String(unmigrated._id)), true);

  // Legacy mobile-accessories slug retains aggregate coverage across migrated accessory categories + unmigrated products
  const aggCheck = await request(app).get('/api/products/category/mobile-accessories');
  assert.equal(aggCheck.status, 200);
  assert.equal(aggCheck.body.some((p) => p.productCode === 'EVX-ANKER-0007'), true);
  assert.equal(aggCheck.body.some((p) => p._id === String(unmigrated._id)), true);

  // Slug vs legacyAlias collision rejected
  const aliasConflict = await request(app)
    .post('/api/categories/admin')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({ name: 'Conflicting', slug: 'chargers' });
  assert.equal(aliasConflict.status, 409);

  // Subcategory belonging to wrong mainCategory rejected on product creation
  const audioCat = await Category.findOne({ slug: 'audio' }).lean();
  const pbSub = await Category.findOne({ slug: 'power-banks' }).lean();
  const mismatchProd = await request(app)
    .post('/api/products')
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({
      name: 'Mismatched Product',
      category: 'Mobile Accessories',
      mainCategory: String(audioCat._id),
      subcategory: String(pbSub._id),
      price: 5000,
      description: 'Test',
      images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
    });
  assert.equal(mismatchProd.status, 400);

  // Combined variation price + in-stock filter requires the SAME active variation to satisfy both
  const phoneCat = await Category.findOne({ slug: 'smartphones' }).lean();
  const splitVarPhone = await Product.create({
    name: 'Split Variation Phone',
    productCode: 'EVX-SPLIT-0001',
    category: 'Electronics',
    mainCategory: phoneCat.parent,
    subcategory: phoneCat._id,
    price: 500000,
    stock: 5,
    hasVariations: true,
    variations: [
      { sku: 'SPLIT-OOS-CHEAP', attributes: { storage: '128GB' }, stock: 0, price: 400000, isActive: true },
      { sku: 'SPLIT-IN-EXP', attributes: { storage: '256GB' }, stock: 5, price: 500000, isActive: true },
    ],
    description: 'Split',
    details: { brand: 'Apple' },
    images: ['https://res.cloudinary.com/demo/image/upload/sample.jpg'],
  });
  const combinedNoMatch = await request(app).get('/api/products/category/smartphones?inStock=true&maxPrice=450000');
  assert.equal(combinedNoMatch.status, 200);
  assert.equal(combinedNoMatch.body.some((p) => p._id === String(splitVarPhone._id)), false);

  const combinedMatch = await request(app).get('/api/products/category/smartphones?inStock=true&minPrice=480000');
  assert.equal(combinedMatch.status, 200);
  assert.equal(combinedMatch.body.some((p) => p._id === String(splitVarPhone._id)), true);
});
