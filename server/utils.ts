export function nowIso(): string {
  return new Date().toISOString();
}

export function seededShuffle(seed: number, items: number[]): number[] {
  const arr = [...items];
  let state = seed;

  function next() {
    const a = 48271;
    const m = 0x7fffffff;
    state = (state * a) % m;
    return state / m;
  }

  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }

  return arr;
}

export function seededCard(seed: number): number[][] {
  const numbers = Array.from({ length: 75 }, (_, idx) => idx + 1);
  const shuffled = seededShuffle(seed, numbers);
  const card: number[][] = [];

  for (let row = 0; row < 15; row += 1) {
    card[row] = [];
    for (let col = 0; col < 5; col += 1) {
      card[row][col] = shuffled[row * 5 + col];
    }
  }

  return card;
}

export function seededSequence(seed: number): number[] {
  return seededShuffle(seed + 1337, Array.from({ length: 75 }, (_, idx) => idx + 1));
}

export function generateSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
