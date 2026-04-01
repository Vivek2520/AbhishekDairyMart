const db = require('../config/db');

/**
 * Generic MySQL DB Service for table CRUD
 * Replaces jsonDataService.js pattern
 */
class DbService {
  constructor(tableName) {
    this.table = tableName;
  }

  async findAll() {
    const [rows] = await db.execute(`SELECT * FROM \`${this.table}\` ORDER BY created_at DESC`);
    return rows;
  }

  async findById(id) {
    const [rows] = await db.execute(`SELECT * FROM \`${this.table}\` WHERE id = ?`, [id]);
    return rows[0] || null;
  }

  async findWhere(condition, params = []) {
    let sql = `SELECT * FROM \`${this.table}\` WHERE `;
    if (typeof condition === 'object') {
      const keys = Object.keys(condition);
      sql += keys.map(k => `\`${k}\` = ?`).join(' AND ');
      params = keys.map(k => condition[k]);
    }
    const [rows] = await db.execute(sql, params);
    return rows;
  }

  async create(record) {
    const fields = Object.keys(record);
    const placeholders = fields.map(() => '?');
    const values = fields.map(f => record[f]);
    const [result] = await db.execute(
      `INSERT INTO \`${this.table}\` (${fields.map(f => `\`${f}\``).join(', ')}) VALUES (${placeholders.join(', ')})`,
      values
    );
    return this.findById(result.insertId);
  }

  async update(id, updates) {
    const fields = Object.keys(updates);
    const setClause = fields.map(f => `\`${f}\` = ?`).join(', ');
    const values = fields.map(f => updates[f]);
    values.push(id);
    const [result] = await db.execute(
      `UPDATE \`${this.table}\` SET ${setClause}, updated_at = NOW() WHERE id = ?`,
      values
    );
    if (result.affectedRows === 0) return null;
    return this.findById(id);
  }

  async delete(id) {
    const [result] = await db.execute(`DELETE FROM \`${this.table}\` WHERE id = ?`, [id]);
    return result.affectedRows > 0;
  }
}

module.exports = {
  users: new DbService('users'),
  products: new DbService('products'),
  carts: new DbService('carts'),
  orders: new DbService('orders'),
  emailVerifications: new DbService('email_verifications')
};

