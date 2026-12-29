import test from 'node:test'
import assert from 'node:assert/strict'
const add = (a,b) => a+b
test('add',()=>assert.equal(add(3,5),8))
