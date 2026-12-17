import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || '1d_test_jwt_secret_value_long';
process.env.ORDER_PROXY_SECRET = process.env.ORDER_PROXY_SECRET || '1d_test_proxy_secret_value_long';

import app from '../app.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import { APPROVED_CATEGORY_SEED, runCategoryMigration } from '../services/categoryMigration.js';

let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Category.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

test('APPROVED_CATEGORY_SEED defines 6 main categories and 16 subcategories', () => {
  assert.equal(APPROVED_CATEGORY_SEED.length, 6);
  const subCount = APPROVED_CATEGORY_SEED.reduce((sum, m) => sum + (m.subcategories?.length || 0), 0);
  assert.equal(subCount, 16);
});

test('Isolated migration preserves all immutable fields, applies Q20i fix, avoids duplicates, and is idempotent', async () => {
  await Category.deleteMany({});
  await Product.deleteMany({});

  const fixtures = await Product.create([
    {
      name: 'Apple iPhone 17 Pro Max',
      productCode: 'EVX-APPLE-0006',
      category: 'Electronics',
      price: 467000,
      discountPrice: 457000,
      stock: 15,
      stockRevision: 2,
      hasVariations: true,
      variations: [
        { sku: 'EVX-APPLE-0006-COSMIC-ORANG-256GB', attributes: { storage: '256GB', color: 'Cosmic Orange' }, stock: 5, discountPrice: 457000 },
        { sku: 'EVX-APPLE-0006-DEEP-BLUE-256GB', attributes: { storage: '256GB', color: 'Deep Blue' }, stock: 5, discountPrice: 457000 },
        { sku: 'EVX-APPLE-0006-SILVER-256GB', attributes: { storage: '256GB', color: 'Silver' }, stock: 5, discountPrice: 459000 },
      ],
      description: 'iPhone',
      details: { brand: 'Apple', ram: '12GB', operatingSystem: 'iOS', screenSize: '6.9"' },
      images: ['https://res.cloudinary.com/demo/image/upload/iphone.jpg'],
    },
    {
      name: 'Anker Zolo 20W USB-C Black',
      productCode: 'EVX-ANKER-0010',
      category: 'Mobile Accessories',
      price: 4500,
      stock: 10,
      description: 'Charger',
      details: { brand: 'Anker', type: 'Wall Charger', wattage: '20W' },
      images: ['https://res.cloudinary.com/demo/image/upload/charger.jpg'],
    },
    {
      name: 'Baseus EnerFill FP11 10000mAh',
      productCode: 'EVX-BASEUS-0001',
      category: 'Power Banks',
      price: 7500,
      stock: 8,
      description: 'Power Bank',
      details: { brand: 'Baseus', capacity: '10000', maximumOutputPower: '15W' },
      images: ['https://res.cloudinary.com/demo/image/upload/pb.jpg'],
    },
    {
      name: 'Anker 310 USB-C Lightning Cable Black',
      productCode: 'EVX-ANKER-0012',
      category: 'Mobile Accessories',
      price: 3200,
      stock: 12,
      description: 'Cable',
      details: { brand: 'Anker', type: 'Lightning to USB-C', length: '1m', fastCharging: true },
      images: ['https://res.cloudinary.com/demo/image/upload/cable.jpg'],
    },
    {
      name: 'Anker Soundcore R50i',
      productCode: 'EVX-ANKER-0001',
      category: 'Mobile Accessories',
      price: 6900,
      stock: 6,
      description: 'Earbuds',
      details: { brand: 'Anker', type: 'True Wireless', noiseCancellation: 'None', waterResistance: 'IPX5' },
      images: ['https://res.cloudinary.com/demo/image/upload/r50i.jpg'],
    },
    {
      name: 'Anker Soundcore Q20i',
      productCode: 'EVX-ANKER-0007',
      category: 'Mobile Accessories',
      price: 18500,
      stock: 4,
      description: 'Headphones',
      details: { brand: 'Anker', type: 'True Wireless', noiseCancellation: 'Active' },
      images: ['https://res.cloudinary.com/demo/image/upload/q20i.jpg'],
    },
  ]);

  const beforeMap = new Map(fixtures.map((p) => [String(p._id), p.toObject()]));

  const dry = await runCategoryMigration({ dryRun: true });
  assert.equal(dry.plannedProductCount, 6);
  assert.equal(dry.updatedProducts, 0);

  const applied = await runCategoryMigration({ dryRun: false });
  assert.equal(applied.categoryCount, 22);
  assert.equal(applied.updatedProducts, 6);

  const postDry = await runCategoryMigration({ dryRun: true });
  assert.equal(postDry.plannedProductCount, 0);

  const afterList = await Product.find({}).lean();
  for (const after of afterList) {
    const before = beforeMap.get(String(after._id));
    assert.equal(after.productId, before.productId);
    assert.equal(after.productCode, before.productCode);
    assert.equal(after.slug, before.slug);
    assert.equal(after.price, before.price);
    assert.equal(after.discountPrice, before.discountPrice);
    assert.equal(after.stock, before.stock);
    assert.equal(after.stockRevision, before.stockRevision);
    assert.deepEqual(after.images, before.images);
    assert.equal(after.isActive, before.isActive);
    assert.equal(after.condition, '');
    assert.equal((after.variations || []).length, (before.variations || []).length);
    for (let i = 0; i < (after.variations || []).length; i += 1) {
      assert.equal(String(after.variations[i]._id), String(before.variations[i]._id));
      assert.equal(after.variations[i].sku, before.variations[i].sku);
    }
    if (after.productCode === 'EVX-ANKER-0007') {
      assert.equal(after.details.type, 'Over-Ear');
    }
  }

  // Legacy mobile-accessories aggregate returns 5 accessory products (no iPhone, no duplicates)
  const accRes = await request(app).get('/api/products/category/mobile-accessories');
  assert.equal(accRes.status, 200);
  const ids = accRes.body.map((p) => p._id);
  assert.equal(new Set(ids).size, 5);
  assert.equal(accRes.body.some((p) => p.productCode === 'EVX-APPLE-0006'), false);
});
