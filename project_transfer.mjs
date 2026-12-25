import { createHash, randomUUID } from 'node:crypto';
import { maskGeneratedIds } from './project.mjs';

// 작품을 조각(구역, 오브젝트 코드, 함수 코드)으로 받아 서버에 없던 조각만 옮긴다.
// ★되살린 작품·해시·파일 바이트는 작품을 통째로 받았을 때와 같아야 한다. 조각은 그 비용만 줄인다.
const CODE_FIELDS = [['objects', 'script'], ['functions', 'content']];
const MARK = `pem-text-${randomUUID()}-`;
const MARKED = new RegExp(`"${MARK}(\\d+)"`);

export class ProjectTransfer {
  constructor() {
    this.held = new Map();
    this.quoted = new Map();
  }

  // 동시에 온 요청이 서로의 조각을 비우지 않게, 요청마다 보낸 목록을 그대로 들고 있는다.
  request() {
    const held = this.held;
    return { known: [...held.keys()], receive: (packed, keep = false) => this.receive(packed, held, keep) };
  }

  receive(packed, held, keep) {
    if (typeof packed === 'string') return JSON.parse(packed); // 새로고침 전의 확장은 통째로 보낸다
    if (packed?.format !== 1) throw new Error('PROJECT_TRANSFER_FORMAT');
    const sent = new Map(packed.blobs), used = keep ? new Map(this.held) : new Map();
    const take = (token) => {
      const text = sent.get(token) ?? held.get(token);
      if (text === undefined) throw new Error('PROJECT_TRANSFER_PART_MISSING');
      used.set(token, text);
      return text;
    };
    const project = {};
    for (const [key, token] of packed.sections) project[key] = JSON.parse(take(token));
    for (const [list, field] of CODE_FIELDS) {
      for (const [index, token] of packed[list]) project[list][index][field] = take(token);
    }
    this.held = used;
    const live = new Set(used.values());
    for (const text of this.quoted.keys()) if (!live.has(text)) this.quoted.delete(text);
    return project;
  }

  // JSON.stringify(value, null, indent)와 같은 바이트. 긴 코드 글의 따옴표 처리만 다시 쓴다.
  pieces(value, indent) {
    if (!value || typeof value !== 'object') return [Buffer.from(JSON.stringify(value, null, indent))];
    const texts = [], skeleton = { ...value };
    for (const [list, field] of CODE_FIELDS) {
      if (!Array.isArray(value[list])) continue;
      skeleton[list] = value[list].map((item) => {
        if (typeof item?.[field] !== 'string') return item;
        return { ...item, [field]: `${MARK}${texts.push(item[field]) - 1}` };
      });
    }
    return JSON.stringify(skeleton, null, indent).split(MARKED).map((part, i) => {
      if (i % 2 === 0) return Buffer.from(part);
      const text = texts[Number(part)];
      if (!this.quoted.has(text)) this.quoted.set(text, Buffer.from(JSON.stringify(text)));
      return this.quoted.get(text);
    });
  }

  hash(project) {
    const sha = createHash('sha256');
    for (const piece of this.pieces(maskGeneratedIds(project))) sha.update(piece);
    return sha.digest('hex');
  }

  file(project) {
    return Buffer.concat(this.pieces(project, 2));
  }
}
