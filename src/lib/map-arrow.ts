/** 0度は先端が下を向く今の矢印。時計回りに増える。 */
export function arrowDegrees(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return ((Math.round(number) % 360) + 360) % 360;
}

/** 画面の下向きを正とした時計回り。yは下が増える。 */
export function rotateScreen(dx: number, dy: number, degrees: number): [number, number] {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [dx * cos - dy * sin, dx * sin + dy * cos];
}
