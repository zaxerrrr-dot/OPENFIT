// Zaślepka dla testu kontraktowego (w Gym: bezpieczny magazyn telefonu). Tutaj pamięć procesu.
const m = new Map()
export const secureGet = async k => m.get(k) ?? null
export const secureSet = async (k, v) => { m.set(k, v) }
export const secureRemove = async k => { m.delete(k) }
