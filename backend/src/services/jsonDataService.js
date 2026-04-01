const fs = require('fs').promises;
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');

// Generic JSON data service for all tables (mutex removed for startup)
class JsonDataService {
  constructor(tableName) {
    this.filePath = path.join(DATA_DIR, `${tableName}.json`);
    this.data = [];
    this.tableName = tableName;
  }

  async init() {
    try {
      await fs.access(this.filePath);
      const content = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(content || '[]');
      this.data = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      this.data = [];
      await this.save();
    }
  }

  async save() {
    // Mutex removed for simple single-process use
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (error) {
      console.error(`Save error for ${this.tableName}:`, error);
    }
  }

  async execute(sqlLikeQuery, params = []) {
    return { affectedRows: 0, insertId: Date.now() };
  }

  findWhere(whereClause) {
    return (Array.isArray(this.data) ? this.data : []).filter(whereClause);
  }

  findOneWhere(whereClause) {
    return (Array.isArray(this.data) ? this.data : []).find(whereClause);
  }

  async create(record) {
    record.id = Date.now();
    record.created_at = new Date().toISOString();
    record.updated_at = record.created_at;
    this.data.unshift(record);
    await this.save();
    return record;
  }

  async findAll() {
    return Array.isArray(this.data) ? this.data : [];
  }

  async findById(id) {
    return this.data.find(item => item.id == id);
  }

  async update(id, updates) {
    const index = this.data.findIndex(item => item.id == id);
    if (index === -1) return null;
    this.data[index] = { ...this.data[index], ...updates, updated_at: new Date().toISOString() };
    await this.save();
    return this.data[index];
  }

  async delete(id) {
    const index = this.data.findIndex(item => item.id == id);
    if (index === -1) return false;
    this.data.splice(index, 1);
    await this.save();
    return true;
  }

  async deleteWhere(whereClause) {
    this.data = this.data.filter(item => !whereClause(item));
    await this.save();
  }

  async updateWhere(whereClause, updates) {
    for (let item of this.data) {
      if (whereClause(item)) {
        Object.assign(item, updates);
        item.updated_at = new Date().toISOString();
      }
    }
    await this.save();
  }
}

// Table instances
module.exports = {
  users: new JsonDataService('users'),
  emailVerifications: new JsonDataService('emailVerifications'),
  carts: new JsonDataService('carts'),
  orders: new JsonDataService('orders'),
  products: new JsonDataService('products'),
  categories: new JsonDataService('categories'),
  admins: new JsonDataService('admins'),
  coupons: new JsonDataService('coupons'),
  inventoryLogs: new JsonDataService('inventory_logs'),
  activityLogs: new JsonDataService('activity_logs'),
  initAll: async () => {
    const tables = ['users', 'emailVerifications', 'carts', 'orders', 'products', 'categories', 'admins', 'coupons', 'inventoryLogs', 'activityLogs'];
    await Promise.all(tables.map(t => module.exports[t].init()));
  },
  db: { execute: async () => ({}) }
};

