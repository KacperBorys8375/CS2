/** Dymne, przejrzyste tworzywo magazynka: widać przez nie naboje. */
import { MeshStandardMaterial } from 'three';

let clear: MeshStandardMaterial | null = null;
export function clearMaterial(): MeshStandardMaterial {
  return (clear ??= new MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.24, transparent: true, opacity: 0.54, envMapIntensity: 1.3 }));
}
