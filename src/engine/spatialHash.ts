// src/engine/spatialHash.ts

import { BaseEntity, Vector2, SpatialHashGrid } from './types';

export class SpatialHashGridImpl implements SpatialHashGrid {
  cellSize: number;
  cells: Map<string, Set<string>>;
  // id -> 所在格子。remove/update 靠它定位，不再按实体当前位置猜格子：
  // 实体若被没走 update 的路径挪动过，按当前位置算会删错格子、留残影。
  private cellKeyById: Map<string, string>;

  constructor(cellSize: number) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.cellKeyById = new Map();
  }

  private getCellKey(pos: Vector2): string {
    const cx = Math.floor(pos.x / this.cellSize);
    const cy = Math.floor(pos.y / this.cellSize);
    return `${cx},${cy}`;
  }

  private addToCell(id: string, key: string): void {
    let cell = this.cells.get(key);
    if (!cell) {
      cell = new Set();
      this.cells.set(key, cell);
    }
    cell.add(id);
    this.cellKeyById.set(id, key);
  }

  private removeFromCell(id: string, key: string): void {
    const cell = this.cells.get(key);
    if (cell) {
      cell.delete(id);
      if (cell.size === 0) {
        this.cells.delete(key);
      }
    }
  }

  insert(entity: BaseEntity): void {
    const key = this.getCellKey(entity.position);
    const existingKey = this.cellKeyById.get(entity.id);
    if (existingKey === key) return;
    if (existingKey !== undefined) {
      // 同 id 已在别的格子里（重复 insert）：先从旧格子挪走，避免一份 id 出现在两格
      this.removeFromCell(entity.id, existingKey);
    }
    this.addToCell(entity.id, key);
  }

  remove(entity: BaseEntity): void {
    const key = this.cellKeyById.get(entity.id);
    if (key === undefined) return; // 从未 insert 过，无事可做
    this.removeFromCell(entity.id, key);
    this.cellKeyById.delete(entity.id);
  }

  update(entity: BaseEntity, _prevPos: Vector2): void {
    const oldKey = this.cellKeyById.get(entity.id);
    if (oldKey === undefined) {
      // 从未 insert 过的实体（例如玩家单独存储、不进哈希）：
      // 直接返回，绝不能因为一次 update 就把它塞进哈希里复活。
      return;
    }
    const newKey = this.getCellKey(entity.position);
    if (oldKey === newKey) return;
    this.removeFromCell(entity.id, oldKey);
    this.addToCell(entity.id, newKey);
  }

  queryNearby(position: Vector2, radius: number): string[] {
    const results: string[] = [];
    const minX = Math.floor((position.x - radius) / this.cellSize);
    const maxX = Math.floor((position.x + radius) / this.cellSize);
    const minY = Math.floor((position.y - radius) / this.cellSize);
    const maxY = Math.floor((position.y + radius) / this.cellSize);

    // 查询半径随玩家体型指数增长（Lvl 10 玩家半径上万，cellSize 固定 22），
    // 包围盒格子数可达上千万——逐格扫空地是后期卡顿的根源。
    // 格子数远多于已占格子时，改遍历已占格子（实体总数封顶 ~150）按坐标过滤。
    const boxCells = (maxX - minX + 1) * (maxY - minY + 1);
    if (boxCells > this.cells.size * 4) {
      for (const [key, cell] of this.cells) {
        const comma = key.indexOf(',');
        const cx = Number(key.slice(0, comma));
        if (cx < minX || cx > maxX) continue;
        const cy = Number(key.slice(comma + 1));
        if (cy < minY || cy > maxY) continue;
        for (const id of cell) results.push(id);
      }
      return results;
    }

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const cell = this.cells.get(`${cx},${cy}`);
        if (cell) {
          for (const id of cell) {
            results.push(id);
          }
        }
      }
    }
    return results;
  }

  clear(): void {
    this.cells.clear();
    this.cellKeyById.clear();
  }
}
