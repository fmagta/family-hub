// Built-in merchant/keyword -> category hints. The Merchants tab (learned from /cat) wins over these.

const HINTS: Record<string, string[]> = {
  Groceries: ['costco', 'safeway', 'kroger', 'trader joe', 'whole foods', 'aldi', 'qfc', 'fred meyer', 'grocery', 'groceries', 'supermarket', 'h mart', 'lidl', 'carrefour', 'tesco', 'sprouts', 'publix', 'market'],
  Dining: ['restaurant', 'cafe', 'coffee', 'starbucks', 'mcdonald', 'pizza', 'lunch', 'dinner', 'breakfast', 'doordash', 'uber eats', 'chipotle', 'takeout', 'burger'],
  Transport: ['gas', 'fuel', 'shell', 'chevron', 'arco', 'uber', 'lyft', 'parking', 'toll', 'bus', 'train', 'car wash', 'oil change'],
  Housing: ['rent', 'mortgage', 'hoa'],
  Utilities: ['electric', 'electricity', 'water bill', 'internet', 'comcast', 'xfinity', 'phone bill', 't-mobile', 'verizon', 'pse', 'utility', 'utilities'],
  Health: ['doctor', 'dentist', 'pharmacy', 'cvs', 'walgreens', 'hospital', 'clinic', 'medicine', 'copay'],
  Kids: ['daycare', 'toys', 'babysitter', 'diapers', 'kids'],
  Education: ['tuition', 'school', 'books', 'course', 'class'],
  Shopping: ['amazon', 'target', 'walmart', 'clothes', 'ikea', 'mall', 'shoes'],
  Entertainment: ['movie', 'cinema', 'concert', 'games', 'tickets'],
  Subscriptions: ['netflix', 'spotify', 'youtube', 'disney', 'hulu', 'icloud', 'subscription'],
  Travel: ['hotel', 'flight', 'airbnb', 'airline'],
  Gifts: ['gift', 'present'],
  Insurance: ['insurance'],
  Salary: ['salary', 'paycheck', 'payroll', 'bonus'],
};

export function guessCategory(text: string, learned: Record<string, string>, allowed: string[]): string | undefined {
  const t = text.toLowerCase();
  // Longest learned merchant first, so "costco gas" beats "costco".
  for (const m of Object.keys(learned).sort((a, b) => b.length - a.length)) {
    if (m && t.includes(m)) return learned[m];
  }
  for (const [cat, words] of Object.entries(HINTS)) {
    if (!allowed.includes(cat)) continue;
    for (const w of words) {
      if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t)) return cat;
    }
  }
  return undefined;
}
