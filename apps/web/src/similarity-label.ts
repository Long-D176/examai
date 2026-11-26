export function similarityLabel(hit: { score: number; level: string }) {
  return `${hit.level === 'NEAR_DUPLICATE' ? 'Gần trùng ngân hàng' : 'Tương tự'} ${Math.round(hit.score * 100)}%`;
}
