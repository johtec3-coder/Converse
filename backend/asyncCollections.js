export async function asyncFind(items, predicate) {
  for (let index = 0; index < items.length; index += 1) {
    if (await predicate(items[index], index, items)) return items[index];
  }
  return undefined;
}

export async function asyncFilter(items, predicate) {
  const filtered = [];
  for (let index = 0; index < items.length; index += 1) {
    if (await predicate(items[index], index, items)) filtered.push(items[index]);
  }
  return filtered;
}

export async function asyncSome(items, predicate) {
  for (let index = 0; index < items.length; index += 1) {
    if (await predicate(items[index], index, items)) return true;
  }
  return false;
}

export async function asyncEvery(items, predicate) {
  for (let index = 0; index < items.length; index += 1) {
    if (!(await predicate(items[index], index, items))) return false;
  }
  return true;
}

export async function asyncForEach(items, callback) {
  for (let index = 0; index < items.length; index += 1) {
    await callback(items[index], index, items);
  }
}
