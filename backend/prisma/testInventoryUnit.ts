import assert from 'node:assert/strict';
import { computeWeightedAverage, allocateLandedCost } from '../src/services/inventory.js';

function testWac() {
  const a = computeWeightedAverage(100, 10000, 100, 14000);
  assert.equal(a.qty, 200);
  assert.equal(a.value, 24000);
  assert.equal(a.avgCost, 120);

  const afterSaleValue = 18000;
  const afterSaleQty = 150;
  assert.equal(Math.round((afterSaleValue / afterSaleQty) * 100) / 100, 120);
  assert.equal(50 * 120, 6000);
}

function testLanded() {
  const shares = allocateLandedCost(
    [
      { quantity: 100, lineTotal: 10000, isInventory: true },
      { quantity: 50, lineTotal: 5000, isInventory: true },
      { quantity: 1, lineTotal: 200, isInventory: false },
    ],
    1500,
    'value',
  );
  assert.equal(shares[0] + shares[1], 1500);
  assert.equal(shares[2], 0);
  assert.ok(Math.abs(shares[0] - 1000) < 0.02);
  assert.ok(Math.abs(shares[1] - 500) < 0.02);
}

testWac();
testLanded();
console.log('unit inventory tests OK');
