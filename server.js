const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { query, isLiveDB, memoryStore } = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// -----------------------------------------------------------
// 1. AUTHENTICATION MODULE API (SQL Server Users table)
// -----------------------------------------------------------
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Username/Email and Password are required.' });
    }

    if (isLiveDB()) {
      const cleanUser = username.replace(/'/g, "''");
      const cleanPass = password.replace(/'/g, "''");
      const sql = `SELECT TOP 1 id, username, email, role FROM Users WHERE (username = '${cleanUser}' OR email = '${cleanUser}') AND password = '${cleanPass}' FOR JSON PATH;`;
      const rows = await query(sql);

      if (rows && rows.length > 0) {
        return res.json({
          success: true,
          message: 'Login successful',
          user: rows[0]
        });
      } else {
        return res.status(401).json({ success: false, message: 'Invalid username/email or password.' });
      }
    } else {
      const user = memoryStore.users.find(
        u => (u.username.toLowerCase() === username.toLowerCase() || u.email.toLowerCase() === username.toLowerCase()) && u.password === password
      );
      if (user) {
        return res.json({
          success: true,
          message: 'Login successful',
          user: { id: user.id, username: user.username, email: user.email, role: user.role }
        });
      } else {
        return res.status(401).json({ success: false, message: 'Invalid username/email or password.' });
      }
    }
  } catch (err) {
    res.status(500).json({ success: false, message: 'Internal Server Error: ' + err.message });
  }
});

// -----------------------------------------------------------
// 2. DASHBOARD MODULE API
// -----------------------------------------------------------
app.get('/api/dashboard/stats', async (req, res) => {
  try {
    if (isLiveDB()) {
      const totalMeds = await query('SELECT COUNT(*) as count FROM medicines FOR JSON PATH;');
      const availableStock = await query("SELECT COUNT(*) as count FROM medicines WHERE stock > min_stock FOR JSON PATH;");
      const lowStock = await query("SELECT COUNT(*) as count FROM medicines WHERE stock <= min_stock FOR JSON PATH;");
      const restockRequired = await query("SELECT COUNT(*) as count FROM restock_requests WHERE status = 'Pending' FOR JSON PATH;");

      const lowStockList = await query(
        'SELECT TOP 5 id, name, stock, min_stock FROM medicines WHERE stock <= min_stock ORDER BY stock ASC FOR JSON PATH;'
      );

      const recentRestocks = await query(`
        SELECT TOP 5 r.id, m.name AS medicine_name, r.quantity, r.status
        FROM restock_requests r
        JOIN medicines m ON r.medicine_id = m.id
        ORDER BY r.id DESC FOR JSON PATH;
      `);

      return res.json({
        success: true,
        stats: {
          totalMedicines: (totalMeds && totalMeds[0]) ? totalMeds[0].count : 5,
          availableStock: (availableStock && availableStock[0]) ? availableStock[0].count : 3,
          lowStock: (lowStock && lowStock[0]) ? lowStock[0].count : 2,
          restockRequired: (restockRequired && restockRequired[0]) ? restockRequired[0].count : 2
        },
        lowStockMedicines: Array.isArray(lowStockList) ? lowStockList : [],
        recentRestockRequests: Array.isArray(recentRestocks) ? recentRestocks : []
      });
    }

    const totalMedicines = memoryStore.medicines.length;
    const available = memoryStore.medicines.filter(m => m.stock > m.min_stock).length;
    const low = memoryStore.medicines.filter(m => m.stock <= m.min_stock).length;
    const pendingRestock = memoryStore.restock_requests.filter(r => r.status === 'Pending').length;

    const lowStockList = memoryStore.medicines
      .filter(m => m.stock <= m.min_stock)
      .slice(0, 5)
      .map(m => ({ id: m.id, name: m.name, stock: m.stock, min_stock: m.min_stock }));

    return res.json({
      success: true,
      stats: {
        totalMedicines,
        availableStock: available,
        lowStock: low,
        restockRequired: pendingRestock
      },
      lowStockMedicines: lowStockList,
      recentRestockRequests: memoryStore.restock_requests.slice(0, 5)
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -----------------------------------------------------------
// 3. MEDICINE MANAGEMENT MODULE APIs
// -----------------------------------------------------------
// GET all medicines
app.get('/api/medicines', async (req, res) => {
  try {
    const search = (req.query.search || '').trim().replace(/'/g, "''");
    if (isLiveDB()) {
      let sql = 'SELECT id, id as code, name, category, stock, min_stock, CONVERT(varchar(10), expiry_date, 120) as expiry_date, status FROM medicines';
      if (search) {
        sql += ` WHERE name LIKE '%${search}%' OR category LIKE '%${search}%' OR id LIKE '%${search}%'`;
      }
      sql += ' ORDER BY id ASC FOR JSON PATH;';
      const medicines = await query(sql);
      return res.json({ success: true, medicines: Array.isArray(medicines) ? medicines : [] });
    }

    let results = memoryStore.medicines;
    if (search) {
      const q = search.toLowerCase();
      results = results.filter(m => 
        m.name.toLowerCase().includes(q) || 
        m.category.toLowerCase().includes(q) || 
        m.id.toLowerCase().includes(q)
      );
    }
    res.json({ success: true, medicines: results });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST add medicine
app.post('/api/medicines', async (req, res) => {
  try {
    const { code, name, category, stock, min_stock, expiry_date } = req.body;
    if (!name || !category || stock === undefined || !expiry_date) {
      return res.status(400).json({ success: false, message: 'Please provide all required medicine fields.' });
    }

    const medCode = (code || `M00${Date.now().toString().slice(-3)}`).replace(/'/g, "''");
    const cleanName = name.replace(/'/g, "''");
    const cleanCategory = category.replace(/'/g, "''");
    const stockVal = parseInt(stock, 10);
    const minStockVal = parseInt(min_stock || 10, 10);
    const statusVal = stockVal <= 0 ? 'Out of Stock' : (stockVal <= minStockVal ? 'Low Stock' : 'In Stock');

    if (isLiveDB()) {
      const sql = `INSERT INTO medicines (id, name, category, stock, min_stock, expiry_date, status) VALUES ('${medCode}', '${cleanName}', '${cleanCategory}', ${stockVal}, ${minStockVal}, '${expiry_date}', '${statusVal}');`;
      await query(sql);
      return res.status(201).json({ success: true, message: 'Medicine added successfully!', id: medCode });
    }

    const newMed = {
      id: medCode,
      code: medCode,
      name,
      category,
      stock: stockVal,
      min_stock: minStockVal,
      expiry_date,
      status: statusVal
    };
    memoryStore.medicines.push(newMed);
    res.status(201).json({ success: true, message: 'Medicine added successfully!', medicine: newMed });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT update medicine
app.put('/api/medicines/:id', async (req, res) => {
  try {
    const id = req.params.id.replace(/'/g, "''");
    const { name, category, stock, min_stock, expiry_date } = req.body;

    const stockVal = parseInt(stock, 10);
    const minStockVal = parseInt(min_stock, 10);
    const statusVal = stockVal <= 0 ? 'Out of Stock' : (stockVal <= minStockVal ? 'Low Stock' : 'In Stock');

    if (isLiveDB()) {
      const sql = `UPDATE medicines SET name = '${name.replace(/'/g, "''")}', category = '${category.replace(/'/g, "''")}', stock = ${stockVal}, min_stock = ${minStockVal}, expiry_date = '${expiry_date}', status = '${statusVal}' WHERE id = '${id}';`;
      await query(sql);
      return res.json({ success: true, message: 'Medicine updated successfully!' });
    }

    const med = memoryStore.medicines.find(m => m.id === id);
    if (!med) return res.status(404).json({ success: false, message: 'Medicine not found.' });

    if (name) med.name = name;
    if (category) med.category = category;
    if (stock !== undefined) med.stock = stockVal;
    if (min_stock !== undefined) med.min_stock = minStockVal;
    if (expiry_date) med.expiry_date = expiry_date;
    med.status = statusVal;

    res.json({ success: true, message: 'Medicine updated successfully!', medicine: med });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE medicine
app.delete('/api/medicines/:id', async (req, res) => {
  try {
    const id = req.params.id.replace(/'/g, "''");
    if (isLiveDB()) {
      await query(`DELETE FROM medicines WHERE id = '${id}';`);
      return res.json({ success: true, message: 'Medicine deleted successfully.' });
    }
    const idx = memoryStore.medicines.findIndex(m => m.id === id);
    if (idx !== -1) memoryStore.medicines.splice(idx, 1);
    res.json({ success: true, message: 'Medicine deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -----------------------------------------------------------
// 4. STOCK & RESTOCK MANAGEMENT MODULE APIs
// -----------------------------------------------------------
// GET stock items or restock requests
app.get('/api/stocks', async (req, res) => {
  try {
    const tab = req.query.tab || 'current';
    const search = (req.query.search || '').trim().replace(/'/g, "''");

    if (tab === 'requests') {
      if (isLiveDB()) {
        const rows = await query(`
          SELECT r.id, r.medicine_id, m.name AS medicine_name, r.quantity, r.status, CONVERT(varchar(19), r.request_date, 120) as requested_at
          FROM restock_requests r
          JOIN medicines m ON r.medicine_id = m.id
          ORDER BY r.id DESC FOR JSON PATH;
        `);
        return res.json({ success: true, requests: Array.isArray(rows) ? rows : [] });
      }
      return res.json({ success: true, requests: memoryStore.restock_requests });
    }

    if (isLiveDB()) {
      let sql = 'SELECT id, name, category, stock, min_stock, status FROM medicines';
      let conditions = [];

      if (tab === 'low') {
        conditions.push('stock <= min_stock');
      }
      if (search) {
        conditions.push(`(name LIKE '%${search}%' OR category LIKE '%${search}%')`);
      }
      if (conditions.length > 0) {
        sql += ' WHERE ' + conditions.join(' AND ');
      }
      sql += ' ORDER BY id ASC FOR JSON PATH;';
      const stocks = await query(sql);
      return res.json({ success: true, stocks: Array.isArray(stocks) ? stocks : [] });
    }

    let stocks = memoryStore.medicines;
    if (tab === 'low') {
      stocks = stocks.filter(m => m.stock <= m.min_stock);
    }
    if (search) {
      stocks = stocks.filter(m => m.name.toLowerCase().includes(search.toLowerCase()) || m.category.toLowerCase().includes(search.toLowerCase()));
    }
    res.json({ success: true, stocks });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST update stock quantity directly
app.post('/api/stocks/update', async (req, res) => {
  try {
    const { medicine_id, new_stock } = req.body;
    const qty = parseInt(new_stock, 10);
    const medId = String(medicine_id).replace(/'/g, "''");

    if (isNaN(qty) || qty < 0) {
      return res.status(400).json({ success: false, message: 'Stock must be a positive number.' });
    }

    if (isLiveDB()) {
      const sql = `
        UPDATE medicines 
        SET stock = ${qty}, 
            status = CASE WHEN ${qty} <= 0 THEN 'Out of Stock' WHEN ${qty} <= min_stock THEN 'Low Stock' ELSE 'In Stock' END 
        WHERE id = '${medId}';
      `;
      await query(sql);
      return res.json({ success: true, message: 'Stock updated successfully!' });
    }

    const med = memoryStore.medicines.find(m => m.id === medicine_id);
    if (med) {
      med.stock = qty;
      med.status = med.stock <= 0 ? 'Out of Stock' : (med.stock <= med.min_stock ? 'Low Stock' : 'In Stock');
      return res.json({ success: true, message: 'Stock updated successfully!', medicine: med });
    }
    res.status(404).json({ success: false, message: 'Medicine not found.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST create restock request (Saves to SQL Server restock_requests table)
app.post('/api/stocks/restock', async (req, res) => {
  try {
    const { medicine_id, quantity } = req.body;
    const medId = String(medicine_id).replace(/'/g, "''");
    const qty = parseInt(quantity, 10) || 50;

    if (!medId) {
      return res.status(400).json({ success: false, message: 'Medicine ID is required.' });
    }

    if (isLiveDB()) {
      const sql = `
        INSERT INTO restock_requests (medicine_id, quantity, status, request_date) 
        VALUES ('${medId}', ${qty}, 'Pending', GETDATE());
      `;
      await query(sql);
      return res.status(201).json({ success: true, message: 'Restock request created in SQL Server!' });
    }

    const med = memoryStore.medicines.find(m => m.id === medicine_id);
    const newReq = {
      id: memoryStore.restock_requests.length + 1,
      medicine_id: medId,
      medicine_name: med ? med.name : 'Medicine',
      quantity: qty,
      status: 'Pending',
      requested_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    memoryStore.restock_requests.unshift(newReq);
    res.status(201).json({ success: true, message: 'Restock request placed successfully!', request: newReq });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -----------------------------------------------------------
// 5. SUPPLIERS & REPORTS MODULE APIs
// -----------------------------------------------------------
app.get('/api/suppliers', async (req, res) => {
  try {
    const search = (req.query.search || '').trim().replace(/'/g, "''");
    if (isLiveDB()) {
      let sql = 'SELECT id, name, contact_person, phone, email FROM suppliers';
      if (search) {
        sql += ` WHERE name LIKE '%${search}%' OR contact_person LIKE '%${search}%' OR email LIKE '%${search}%'`;
      }
      sql += ' ORDER BY id ASC FOR JSON PATH;';
      const suppliers = await query(sql);
      return res.json({ success: true, suppliers: Array.isArray(suppliers) ? suppliers : [] });
    }

    let suppliers = memoryStore.suppliers;
    if (search) {
      suppliers = suppliers.filter(s =>
        s.name.toLowerCase().includes(search.toLowerCase()) ||
        s.contact_person.toLowerCase().includes(search.toLowerCase()) ||
        s.email.toLowerCase().includes(search.toLowerCase())
      );
    }
    res.json({ success: true, suppliers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Add supplier
app.post('/api/suppliers', async (req, res) => {
  try {
    const { name, contact_person, phone, email } = req.body;
    if (!name || !contact_person || !phone || !email) {
      return res.status(400).json({ success: false, message: 'All supplier fields are required.' });
    }

    if (isLiveDB()) {
      const sql = `INSERT INTO suppliers (name, contact_person, phone, email) VALUES ('${name.replace(/'/g, "''")}', '${contact_person.replace(/'/g, "''")}', '${phone.replace(/'/g, "''")}', '${email.replace(/'/g, "''")}');`;
      await query(sql);
      return res.status(201).json({ success: true, message: 'Supplier added successfully!' });
    }

    const newSup = {
      id: memoryStore.suppliers.length + 1,
      name,
      contact_person,
      phone,
      email
    };
    memoryStore.suppliers.push(newSup);
    res.status(201).json({ success: true, message: 'Supplier added successfully!', supplier: newSup });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Update supplier
app.put('/api/suppliers/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { name, contact_person, phone, email } = req.body;

    if (isLiveDB()) {
      const sql = `UPDATE suppliers SET name = '${name.replace(/'/g, "''")}', contact_person = '${contact_person.replace(/'/g, "''")}', phone = '${phone.replace(/'/g, "''")}', email = '${email.replace(/'/g, "''")}' WHERE id = ${id};`;
      await query(sql);
      return res.json({ success: true, message: 'Supplier updated successfully!' });
    }

    const sup = memoryStore.suppliers.find(s => s.id === id);
    if (!sup) return res.status(404).json({ success: false, message: 'Supplier not found.' });

    if (name) sup.name = name;
    if (contact_person) sup.contact_person = contact_person;
    if (phone) sup.phone = phone;
    if (email) sup.email = email;

    res.json({ success: true, message: 'Supplier updated successfully!', supplier: sup });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete supplier
app.delete('/api/suppliers/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isLiveDB()) {
      await query(`DELETE FROM suppliers WHERE id = ${id};`);
      return res.json({ success: true, message: 'Supplier deleted successfully.' });
    }
    const idx = memoryStore.suppliers.findIndex(s => s.id === id);
    if (idx !== -1) memoryStore.suppliers.splice(idx, 1);
    res.json({ success: true, message: 'Supplier deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Reports Generator
app.get('/api/reports/:type', async (req, res) => {
  try {
    const { type } = req.params;

    if (isLiveDB()) {
      if (type === 'stock') {
        const rows = await query('SELECT id as code, name, category, stock, min_stock, status FROM medicines ORDER BY stock ASC FOR JSON PATH;');
        return res.json({ success: true, title: 'Stock Report', data: Array.isArray(rows) ? rows : [] });
      }
      if (type === 'restock') {
        const rows = await query(`
          SELECT r.id, m.name AS medicine_name, r.quantity, r.status, CONVERT(varchar(19), r.request_date, 120) as requested_at
          FROM restock_requests r
          JOIN medicines m ON r.medicine_id = m.id
          ORDER BY r.id DESC FOR JSON PATH;
        `);
        return res.json({ success: true, title: 'Restock History Report', data: Array.isArray(rows) ? rows : [] });
      }
      if (type === 'expiry') {
        const rows = await query("SELECT id as code, name, category, stock, CONVERT(varchar(10), expiry_date, 120) as expiry_date FROM medicines WHERE expiry_date <= DATEADD(month, 6, GETDATE()) ORDER BY expiry_date ASC FOR JSON PATH;");
        return res.json({ success: true, title: 'Near Expiry Report', data: Array.isArray(rows) ? rows : [] });
      }
      if (type === 'supplier') {
        const rows = await query('SELECT name, contact_person, phone, email FROM suppliers ORDER BY name ASC FOR JSON PATH;');
        return res.json({ success: true, title: 'Supplier Directory Report', data: Array.isArray(rows) ? rows : [] });
      }
    }

    if (type === 'stock') {
      const data = memoryStore.medicines.map(m => ({ code: m.id, name: m.name, category: m.category, stock: m.stock, min_stock: m.min_stock, status: m.status }));
      return res.json({ success: true, title: 'Stock Report', data });
    }
    if (type === 'restock') {
      return res.json({ success: true, title: 'Restock History Report', data: memoryStore.restock_requests });
    }
    if (type === 'expiry') {
      const data = memoryStore.medicines.map(m => ({ code: m.id, name: m.name, stock: m.stock, expiry_date: m.expiry_date }));
      return res.json({ success: true, title: 'Near Expiry Report', data });
    }
    if (type === 'supplier') {
      return res.json({ success: true, title: 'Supplier Directory Report', data: memoryStore.suppliers });
    }

    return res.status(400).json({ success: false, message: 'Invalid report type requested.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Start Express Server
app.listen(PORT, () => {
  console.log(`🚀 Medicine Restock Management Server running on http://localhost:${PORT}`);
});
