// Plain-language definitions shown next to terms in the UI (brief, Task 13). Written for someone new to crypto.

export type GlossaryKey = 'liquidity' | 'holder' | 'mint authority' | 'freeze authority' | 'FDV' | 'wash trading';

export const GLOSSARY: Record<GlossaryKey, string> = {
  liquidity:
    'Money sitting in trading pools that lets people buy and sell the token. Low liquidity means a single large sale can move the price a lot, and you may not be able to sell at the price you see.',
  holder:
    'A wallet that owns some of the token. When a few holders own most of the supply, any one of them can sell and push the price down.',
  'mint authority':
    'A key that can create new tokens at any time. If it is still open, the supply can be inflated and your share diluted. Revoked means nobody can mint more.',
  'freeze authority':
    'A key that can freeze token accounts so their owners cannot sell or move the token. Open means someone still holds that power. Revoked means nobody does.',
  FDV:
    'Fully diluted valuation: the token price multiplied by the total supply. A high FDV next to low liquidity means a large valuation rests on little real money.',
  'wash trading':
    'Trading with yourself or with friendly wallets to make volume look bigger than it is. Volume far above liquidity can be a sign of it.',
};
