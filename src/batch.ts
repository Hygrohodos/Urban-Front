import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Collects static boxes and emits one mesh per material to keep draw calls low. */
export class MeshBatch {
  private geos = new Map<string, THREE.BufferGeometry[]>();
  private mats = new Map<string, THREE.MeshLambertMaterial>();

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, emissive = 0): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    const key = `${color}:${emissive}`;
    const list = this.geos.get(key);
    if (list) list.push(geo);
    else this.geos.set(key, [geo]);
  }

  finish(group: THREE.Group): void {
    for (const [key, list] of this.geos) {
      const merged = mergeGeometries(list, false);
      for (const geo of list) geo.dispose();
      if (!merged) continue;
      let mat = this.mats.get(key);
      if (!mat) {
        const [colorText, emissiveText] = key.split(":");
        const color = Number(colorText);
        const emissive = Number(emissiveText);
        mat = new THREE.MeshLambertMaterial({
          color,
          emissive,
          // Bright (lamp / window) glows burn hotter than the faint blue window tint.
          emissiveIntensity: emissive ? (((emissive >> 16) & 255) > 0xa0 ? 1.1 : 0.45) : 0,
        });
        this.mats.set(key, mat);
      }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.geos.clear();
  }
}
