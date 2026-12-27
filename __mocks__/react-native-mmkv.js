const { useSyncExternalStore } = require('react');

class MMKV {
  constructor() {
    this.store = new Map();
    this.listeners = new Set();
  }
  getString(key) {
    return this.store.has(key) ? this.store.get(key) : undefined;
  }
  getBoolean(key) {
    const value = this.store.get(key);
    return typeof value === 'boolean' ? value : false;
  }
  getNumber(key) {
    const value = this.store.get(key);
    return typeof value === 'number' ? value : 0;
  }
  set(key, value) {
    this.store.set(key, value);
    this.notify();
  }
  contains(key) {
    return this.store.has(key);
  }
  remove(key) {
    const removed = this.store.delete(key);
    this.notify();
    return removed;
  }
  clearAll() {
    this.store.clear();
    this.notify();
  }
  notify() {
    this.listeners.forEach((listener) => listener());
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  getAllKeys() {
    return Array.from(this.store.keys());
  }
}

function createMMKV() {
  return new MMKV();
}

function useMMKVObject(key, instance) {
  const json = useSyncExternalStore(
    (listener) => instance.subscribe(listener),
    () => instance.getString(key),
  );
  return [json === undefined ? undefined : JSON.parse(json), (value) => instance.set(key, JSON.stringify(value))];
}

module.exports = { MMKV, createMMKV, useMMKVObject };
