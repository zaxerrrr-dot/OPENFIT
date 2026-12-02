// Prosty licznik w pamięci (okno przesuwne). Jeden proces, jeden użytkownik – nie potrzeba więcej.
export class Limiter {
  constructor({ max, windowMs, now = () => Date.now() }) { this.max = max; this.windowMs = windowMs; this.now = now; this.hits = new Map(); }
  #fresh(key) {
    const cut = this.now() - this.windowMs;
    const list = (this.hits.get(key) || []).filter(t => t > cut);
    if (list.length) this.hits.set(key, list); else this.hits.delete(key);
    return list;
  }
  blocked(key) { return this.#fresh(key).length >= this.max; }
  hit(key) {
    const list = this.#fresh(key); list.push(this.now()); this.hits.set(key, list);
    if (this.hits.size > 10000) this.hits.delete(this.hits.keys().next().value); // bez wycieku pamięci
  }
}
