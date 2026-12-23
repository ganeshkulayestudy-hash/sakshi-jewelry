// Demo catalogue (prices in paise). Replace with your real stock via the admin panel.
const P = (slug, name, category, metal, purity, price, mrp, stock, weight, featured, description) =>
  ({ slug, name, category, metal, purity, price_paise: price * 100, mrp_paise: mrp ? mrp * 100 : null, stock, weight_g: weight, featured, description });

export const PRODUCTS = [
  P('aarohi-solitaire-ring', 'Aarohi Solitaire Ring', 'rings', 'Gold', '22K', 42500, 46000, 6, 3.2, 1, 'A timeless six-prong solitaire in hallmarked 22K gold with a brilliant-cut stone. Light enough for daily wear, special enough for the proposal.'),
  P('mira-rose-gold-band', 'Mira Rose Gold Band', 'rings', 'Rose Gold', '18K', 18900, null, 12, 2.1, 0, 'A slim stackable band in warm 18K rose gold with a mirror finish. Wear one, or stack three.'),
  P('kavya-cocktail-ring', 'Kavya Cocktail Ring', 'rings', 'Gold', '22K', 58800, 63000, 3, 5.4, 1, 'A statement ring with a floral cluster setting, handcrafted by Mumbai karigars.'),
  P('tara-temple-necklace', 'Tara Temple Necklace', 'necklaces', 'Gold', '22K', 186500, 199000, 2, 21.5, 1, 'Traditional temple-work necklace with Lakshmi motifs. A festive and bridal heirloom piece.'),
  P('ishani-chain-pendant-set', 'Ishani Chain & Pendant Set', 'necklaces', 'Gold', '18K', 64500, null, 5, 7.8, 0, 'Fine rope chain with a matching teardrop pendant. Gift-ready in a velvet box.'),
  P('sia-silver-choker', 'Sia Oxidised Silver Choker', 'necklaces', 'Silver', '925', 7400, 8900, 20, 28, 0, 'Oxidised sterling-silver choker with tribal detailing. Pairs beautifully with kurtas and western wear.'),
  P('naina-jhumka-earrings', 'Naina Jhumka Earrings', 'earrings', 'Gold', '22K', 38200, 41000, 8, 6.9, 1, 'Classic dome jhumkas with pearl drops and fine filigree. Lightweight and comfortable.'),
  P('zoya-diamond-studs', 'Zoya Studs', 'earrings', 'White Gold', '18K', 29900, null, 10, 2.4, 1, 'Everyday studs in 18K white gold with sparkling round stones. The one pair you never take off.'),
  P('riya-hoop-earrings', 'Riya Rose Gold Hoops', 'earrings', 'Rose Gold', '18K', 15600, null, 14, 3.0, 0, 'Medium hoops with a soft twist texture that catches the light.'),
  P('anvi-gold-bangle-pair', 'Anvi Gold Bangle Pair', 'bangles', 'Gold', '22K', 142000, 150000, 4, 16.0, 1, 'A pair of hand-engraved 22K bangles with a traditional pattern. Sold as a pair.'),
  P('diya-kada', 'Diya Polished Kada', 'bangles', 'Gold', '22K', 96500, null, 5, 11.2, 0, 'A bold, polished kada with a comfortable screw clasp. Unisex styling.'),
  P('leher-silver-bangles', 'Leher Silver Bangles (Set of 4)', 'bangles', 'Silver', '925', 9800, 11500, 18, 36, 0, 'Four lightly textured sterling-silver bangles, a modern everyday stack.'),
  P('om-pendant', 'Om Gold Pendant', 'pendants', 'Gold', '22K', 22400, null, 15, 3.6, 0, 'A finely detailed Om pendant, a thoughtful gift for any occasion.'),
  P('heart-whisper-pendant', 'Whisper Heart Pendant', 'pendants', 'Rose Gold', '18K', 12800, 14500, 11, 1.9, 1, 'Delicate heart pendant on a fine adjustable chain.'),
  P('shubh-mangalsutra', 'Shubh Mangalsutra', 'mangalsutra', 'Gold', '22K', 78500, 82000, 6, 9.4, 1, 'Black bead mangalsutra with a classic gold vati. Hallmarked and lightweight.'),
  P('prerna-short-mangalsutra', 'Prerna Short Mangalsutra', 'mangalsutra', 'Gold', '18K', 31900, null, 9, 4.2, 0, 'A modern short mangalsutra for everyday and office wear.'),
];
