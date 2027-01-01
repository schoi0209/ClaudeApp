// A made-up two-bedroom apartment, in metres (y up). Not a real home.
export const SAMPLE = {
  meta: { name: 'Sample Apartment', sub: 'Made-up plan for trying the app', city: 'Sydney', lat: -33.87, north_deg: 15, storeys: 6 },
  walls: [[0, 0, .2, 10.4], [8.8, 0, 9, 10.4], [.2, 0, 8.8, .2], [.2, 10.2, 8.8, 10.4], [0, 10.4, .15, 12.4], [5.4, 5.3, 5.5, 10.2], [5.5, 5.3, 8.8, 5.4], [4.7, .2, 4.8, 5.4], [4.8, 5.3, 5.4, 5.4],
    [4.8, 3.3, 8.8, 3.4], [5.4, 3.4, 5.5, 5.3], [6.6, 3.4, 6.7, 5.3], [3.4, .2, 3.5, 2.6], [.2, 2.5, 3.5, 2.6], [2.3, .2, 2.4, 1.2], [2.4, 1.1, 3.4, 1.2]],
  rooms: [
    { name: 'Living / Dining', zone: 'shared', rects: [[.1, 5.2, 5.45, 10.3]] }, { name: 'Kitchen', zone: 'shared', rects: [[.1, 2.55, 3.5, 5.2]] }, { name: 'Corridor', zone: 'service', rects: [[3.45, .1, 4.75, 5.2]] },
    { name: 'Bathroom', zone: 'service', rects: [[.1, .1, 2.35, 2.55], [2.35, 1.15, 3.45, 2.55]] }, { name: 'Laundry', zone: 'service', rects: [[2.35, .1, 3.45, 1.15]] }, { name: 'Bedroom 2', zone: 'private', rects: [[4.75, .1, 8.9, 3.35]] },
    { name: 'S1', zone: 'service', rects: [[4.75, 3.35, 5.45, 5.35]] }, { name: 'Robe', zone: 'private', rects: [[5.45, 3.35, 6.65, 5.35]] }, { name: 'Ensuite', zone: 'service', rects: [[6.65, 3.35, 8.9, 5.35]] }, { name: 'Master Bedroom', zone: 'private', rects: [[5.45, 5.35, 8.9, 10.3]] }],
  balcony: { rect: [.15, 10.4, 5.45, 12.4] },
  windows: [{ rect: [.8, 10.2, 4.8, 10.4], door: true }, { rect: [0, 6.4, .2, 8.8] }, { rect: [0, 3.2, .2, 4.6] }, { rect: [6, 10.2, 8.3, 10.4] }, { rect: [8.8, .7, 9, 2.7] }, { rect: [8.8, 4, 9, 4.8] }],
  doors: [{ gap: [3.65, 0, 4.55, .2], entry: true }, { gap: [3.4, .25, 3.5, 1.05] }, { gap: [3.4, 1.5, 3.5, 2.3] }, { gap: [4.7, 2.2, 4.8, 3.05] }, { gap: [4.7, 3.9, 4.8, 4.8] }, { gap: [5.4, 5.6, 5.5, 6.45] }, { gap: [5.65, 5.3, 6.45, 5.4] }, { gap: [6.9, 5.3, 7.7, 5.4] }],
  fixed: [[.2, 2.6, 2.6, 3.2], [1.1, 4.5, 3, 5.2]],
};
