import assert from 'node:assert/strict';
import { attachmentPaths, uploadBatches } from '../src/shared/uploadBatches.ts';

for (const limit of [10, 20, 7]) {
  for (const count of [0, 1, 20, 21, 53, 201]) {
    const files = Array.from({ length: count }, (_, i) => i);
    const saved = [];
    await uploadBatches(files, limit, async (batch, offset) => {
      assert.equal(offset, saved.length);
      assert(batch.length <= limit);
      await Promise.resolve();
      saved.push(...batch);
    });
    assert.deepEqual(saved, files);
  }
}
let calls = 0;
await assert.rejects(uploadBatches([1, 2, 3], 1, async () => {
  if (++calls === 2) throw Error('offline');
}), /offline/);
assert.equal(calls, 2);
await assert.rejects(uploadBatches([], 0, async () => {}));
const path = '/home/cloudcli/.cloudcli/assets/123-9_screenshot.png';
assert.deepEqual(attachmentPaths([{ path }], 1), [path]);
assert.throws(() => attachmentPaths([], 1));
for (const suffix of ['\r', '\n', ';id', '\x1b[Z', '$(id)', '/../../outside']) {
  assert.throws(() => attachmentPaths([{ path: path + suffix }], 1));
}
console.log('Attachment paths and upload batches passed');
