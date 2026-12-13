// "+" is part of a model name (Galaxy S26 vs S26+), so it reads as "plus" instead of being dropped.
const norm = value => String(value || '').toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]/g, '');
// What an order needs printed, grouped the way it's printed: each item's case, then each faceplate
// (its top and bottom pieces). Parts (buttons, membranes, bridges, inserts) are printed ahead in bulk.
// The case asset and faceplate assemblies an order line is made of, matched the same way everywhere.
// PlayCase cases have no style; the plain Basic Case (playcase.gg/shop/basic-case) is fit.style "Basic".
export const BASIC = 'Basic';
export const isBasicCase = item => /^basic case\b/i.test(item?.name || '');
export const caseAssets = (phone, assets, style = '') => assets.filter(a => a.type === 'Case' && norm(a.fit.phone) === norm(phone) && norm(a.fit.style) === norm(style));
export const lineSize = phone => /plus|pro max/i.test(phone) ? 'Plus' : 'Standard';
export const optionStyle = name => name.match(/\b(handheld|ds|classic)\b/i)?.[1];
export function faceplateAssemblies(style, size, assets, assemblies) {
  return assemblies.filter(a => a.type === 'Faceplate' && a.components.some(c => {
    const part = assets.find(x => x.id === c.assetId);
    return part?.type === 'Faceplate' && norm(part.fit.style) === norm(style) && norm(part.fit.size) === norm(size);
  }));
}
// The assembly a product without a phone is made from (e.g. "PlayPad" -> "PlayPad 70.6mm - complete ..."):
// the one Faceplate assembly whose name starts with the product's name.
export function productAssembly(item, assemblies) {
  const name = norm(item.name);
  if (!name || /^playcase/i.test(item.name || '')) return null;
  const hits = assemblies.filter(a => a.type === 'Faceplate' && norm(a.name).startsWith(name));
  return hits.length === 1 ? hits[0] : null;
}
// The pieces of an assembly printed for an order: its body pieces, plus any part marked to print per order.
// Other parts are printed ahead in bulk and bought parts aren't printed.
function orderPieces(assembly, assets, qty, review) {
  const pieces = [];
  if (!assembly.components.length) review.push(`${assembly.name}: no active parts`);
  for (const c of assembly.components) {
    const a = assets.find(x => x.id === c.assetId);
    if (!a) review.push(`${assembly.name}: missing part`);
    else if (a.type !== 'Purchased' && (a.type !== 'Part' || c.perOrder)) pieces.push({ asset: a, needed: qty * Math.max(1, Number(c.quantity) || 1) });
  }
  return pieces;
}
export function orderRequirements(order, assets, assemblies) {
  const review = [], groups = [];
  if (order.sourceReview) review.push('Store items changed: review requirements');
  if (!order.items?.length) review.push('No order items');
  (order.items || []).forEach((item, n) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    // A Basic Case added to another product (the PlayPad's "Add a basic case" option) is printed for that line.
    if (item.basicCase) {
      const bc = caseAssets(item.basicCase, assets, BASIC);
      if (bc.length !== 1) review.push(`${item.basicCase}: basic case missing or ambiguous`);
      else groups.push({ key: `${n}:basic-case`, label: 'basic case', item: item.id, pieces: [{ asset: bc[0], needed: qty }] });
    }
    if (!item.phone) {
      // A product that isn't a phone kit (a baggie of replacement parts, a loose faceplate, a pouch) is put
      // together by hand: one line to tick off, never printed. A PlayCase kit without a phone is a data problem.
      // A product built from an assembly (the PlayPad) prints on demand, like a PlayCase.
      const product = productAssembly(item, assemblies);
      if (product) {
        const pieces = orderPieces(product, assets, qty, review);
        if (pieces.length) groups.push({ key: `${n}:product`, label: item.name, item: item.id, pieces });
        else review.push(`${product.name}: no parts marked to print per order`);
        return;
      }
      if (!/^playcase/i.test(item.name || '')) { groups.push({ key: `${n}:item`, label: item.name, kind: 'item', item: item.id, pieces: [{ asset: { id: `item:${item.id}`, name: item.name }, needed: qty }] }); return; }
      review.push(`${item.name}: phone model or requirements unknown`); return;
    }
    const basic = isBasicCase(item);
    const cases = caseAssets(item.phone, assets, basic ? BASIC : '');
    if (cases.length !== 1) review.push(`${item.phone}: ${basic ? 'basic case' : 'case'} missing or ambiguous`);
    else groups.push({ key: `${n}:case`, label: basic ? 'basic case' : 'case', item: item.id, pieces: [{ asset: cases[0], needed: qty }] });
    if (basic) return;   // a Basic Case is just the case (its camera bumper prints on the same plate)
    const size = lineSize(item.phone);
    // Missing options on a kit must not silently mean case-only.
    if (!item.parts?.length && !/case only/i.test(item.name)) review.push(`${item.name}: faceplate requirements not specified`);
    for (const option of item.parts || []) {
      const style = optionStyle(option.name);
      if (!style) { review.push(`${option.name}: requirements unknown`); continue; }
      const matches = faceplateAssemblies(style, size, assets, assemblies);
      if (matches.length !== 1) { review.push(`${style} ${size}: assembly missing or ambiguous`); continue; }
      const assembly = matches[0], pieces = orderPieces(assembly, assets, qty, review);
      const label = `${style.length <= 2 ? style.toUpperCase() : style[0].toUpperCase() + style.slice(1).toLowerCase()} faceplate`;
      if (pieces.length) groups.push({ key: `${n}:${norm(style)}`, label, item: item.id, pieces });
    }
  });
  return { review, groups };
}
// The sliced plates linked to each asset.
const platesFor = (files) => {
  const map = new Map();
  for (const f of files) for (const p of f.plates) for (const c of p.coverage || []) {
    if (!map.has(c.assetId)) map.set(c.assetId, []);
    map.get(c.assetId).push({ fileId: f.id, fileName: f.name, plate: p.index });
  }
  return map;
};
export function orderReadiness(order, assets, assemblies, files) {
  const { review, groups } = orderRequirements(order, assets, assemblies);
  const linked = platesFor(files), missing = [], required = new Map();
  // Hand-assembled items need no sliced file.
  for (const g of groups) if (g.kind !== 'item') for (const p of g.pieces) required.set(p.asset.id, p.asset);
  // Ready once every case and faceplate piece has a sliced plate linked; STL versions don't matter.
  for (const a of required.values()) if (!linked.has(a.id)) missing.push(`${a.name}: no sliced file`);
  return {status: review.length ? 'review' : missing.length ? 'missing' : 'ready', reasons: [...new Set([...review, ...missing])], required: required.size};
}
// The print buttons for an order: each group with its pieces, how many are printed, and the plate to print.
// Keep the original ID for the first occurrence so existing prints and watches still
// count. Later occurrences get independent credits. Old aggregate counts spill over
// in the same order as before until the checklist is edited.
export function orderPrintPlan(order, assets, assemblies, files, printed = {}) {
  const { groups } = orderRequirements(order, assets, assemblies), linked = platesFor(files), left = { ...printed };
  const seen = new Set();
  return groups.flatMap(g => {
    const pieces = g.pieces.map(({ asset, needed }) => {
      const creditId = seen.has(asset.id) ? JSON.stringify([asset.id, g.item ?? g.key.split(":")[0], g.key.split(":").slice(1)]) : asset.id;
      seen.add(asset.id);
      const legacy = Math.min(needed, left[asset.id] || 0);
      const done = Math.min(needed, legacy + (creditId === asset.id ? 0 : printed[creditId] || 0));
      left[asset.id] = (left[asset.id] || 0) - legacy;
      return { assetId: asset.id, creditId, name: asset.name, needed, done, plates: linked.get(asset.id) || [] };
    });
    // Split only after assigning credit IDs. Existing product counts and active
    // print watches must still match the same piece on each order line.
    if (g.key.endsWith(':product') && norm(g.label).startsWith('playpad')) {
      const rows = { frame: [], membrane: [], cover: [] };
      for (const piece of pieces) {
        const name = piece.name + ' ' + (piece.plates[0]?.fileName || '');
        if (/\bmembrane\b/i.test(name)) rows.membrane.push(piece);
        else if (/\b(cap|cover|storage plate)\b/i.test(name)) rows.cover.push(piece);
        else rows.frame.push(piece);
      }
      return Object.entries(rows).filter(([, parts]) => parts.length).map(([part, parts]) =>
        printGroup({ key: g.key + ':' + part, label: 'PlayPad ' + part }, parts));
    }
    return [printGroup(g, pieces)];
  });
}

function printGroup({ key, label, kind }, pieces) {
  const next = pieces.find(p => p.done < p.needed && p.plates.length);
  return {
    key, label, ...(kind ? { kind } : {}), pieces,
    done: pieces.every(p => p.done >= p.needed),
    next: next ? { assetId: next.assetId, name: next.name, ...next.plates[0] } : null,
  };
}

// A combined plate can make several pieces, but only for the selected order line.
export function plateCredits(plan, groupKey, plate, target) {
  const line = groupKey.split(":")[0];
  const covered = new Set((plate?.coverage || []).map(c => c.assetId));
  covered.add(target);
  const ids = new Map();
  for (const group of plan) {
    if (group.key.split(":")[0] !== line) continue;
    for (const p of group.pieces) {
      if (p.done < p.needed && covered.has(p.assetId) && (!ids.has(p.assetId) || group.key === groupKey))
        ids.set(p.assetId, p.creditId ?? p.assetId);
    }
  }
  return [...ids.values()];
}

export function groupColor(order, group) {
  return order.items[Number(group.key.split(":")[0])]?.colorway;
}
