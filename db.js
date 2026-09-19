const { exec } = require('child_process');
require('dotenv').config();

const server = process.env.DB_SERVER || 'localhost';
const database = process.env.DB_NAME || 'medicine_restock_db';

let isConnected = false;
let initPromise = null;

// Test SQL Server / SSMS connectivity using sqlcmd (Windows Authentication / Trusted Connection)
function initDB() {
  if (initPromise) return initPromise;
  initPromise = new Promise((resolve) => {
    exec(`sqlcmd -E -S "${server}" -C -d "${database}" -Q "SET NOCOUNT ON; SELECT 1 as status;"`, (err, stdout) => {
      if (!err && stdout && stdout.includes('1')) {
        console.log(`✅ Connected successfully to Microsoft SQL Server database: ${database} (${server})`);
        isConnected = true;
        resolve(true);
      } else {
        console.warn(`⚠️ Could not connect to SQL Server (${err ? err.message : 'No output'}).`);
        console.warn('ℹ️ Running in fallback mode with memoryStore.');
        isConnected = false;
        resolve(false);
      }
    });
  });
  return initPromise;
}

initDB();

// Execute a SQL query on Microsoft SQL Server and return parsed JSON
async function query(sqlText) {
  // Ensure connection check has completed
  await initDB();

  if (!isConnected) {
    return null;
  }

  return new Promise((resolve, reject) => {
    const cleanSql = `SET NOCOUNT ON; ${sqlText.trim()}`;
    const command = `sqlcmd -E -S "${server}" -C -d "${database}" -y 0 -Q "${cleanSql.replace(/"/g, '""')}"`;

    exec(command, { maxBuffer: 1024 * 1024 * 10 }, (err, stdout, stderr) => {
      if (err) {
        console.error('SQL Server Query Error:', err.message);
        return reject(err);
      }
      try {
        const trimmed = stdout.trim();
        if (!trimmed) {
          return resolve([]);
        }
        // Try parsing JSON result
        const parsed = JSON.parse(trimmed);
        resolve(parsed);
      } catch (jsonErr) {
        // If not JSON, return raw output
        resolve(stdout.trim());
      }
    });
  });
}

// Fallback in-memory dataset in case SQL Server is stopped
const memoryStore = {
  users: [
    { id: 1, username: 'admin', email: 'admin@pharmacy.com', password: 'admin123', role: 'Admin' }
  ],
  suppliers: [
    { id: 1, name: 'MedPlus Distributors', contact_person: 'R. Kumar', phone: '9876543210', email: 'medplus@gmail.com' },
    { id: 2, name: 'HealthCare Pvt Ltd', contact_person: 'S. Priya', phone: '8765432109', email: 'healthcare@gmail.com' },
    { id: 3, name: 'Apollo Suppliers', contact_person: 'S. Aravind', phone: '9001234567', email: 'apollo@gmail.com' },
    { id: 4, name: 'LifeCare Pharma', contact_person: 'K. Divya', phone: '9445678901', email: 'lifecare@gmail.com' }
  ],
  medicines: [
    { id: 'M001', code: 'M001', name: 'Paracetamol', category: 'Pain Relief', stock: 50, min_stock: 10, expiry_date: '2026-12-31', status: 'In Stock' },
    { id: 'M002', code: 'M002', name: 'Amoxicillin', category: 'Antibiotic', stock: 5, min_stock: 10, expiry_date: '2026-08-15', status: 'Low Stock' },
    { id: 'M003', code: 'M003', name: 'Cetirizine', category: 'Allergy', stock: 20, min_stock: 10, expiry_date: '2026-11-20', status: 'In Stock' },
    { id: 'M004', code: 'M004', name: 'Vitamin D3', category: 'Vitamin', stock: 8, min_stock: 10, expiry_date: '2026-09-10', status: 'Low Stock' },
    { id: 'M005', code: 'M005', name: 'Metformin', category: 'Diabetes', stock: 30, min_stock: 10, expiry_date: '2026-12-01', status: 'In Stock' }
  ],
  restock_requests: [
    { id: 1, medicine_id: 'M002', medicine_name: 'Amoxicillin', quantity: 50, status: 'Pending', requested_at: '2026-09-18 16:50:48' },
    { id: 2, medicine_id: 'M001', medicine_name: 'Paracetamol', quantity: 100, status: 'Processing', requested_at: '2026-09-18 16:50:48' },
    { id: 3, medicine_id: 'M003', medicine_name: 'Cetirizine', quantity: 30, status: 'Approved', requested_at: '2026-09-18 16:50:48' },
    { id: 4, medicine_id: 'M004', medicine_name: 'Vitamin D3', quantity: 40, status: 'Pending', requested_at: '2026-09-18 16:50:48' },
    { id: 5, medicine_id: 'M005', medicine_name: 'Metformin', quantity: 60, status: 'Processing', requested_at: '2026-09-18 16:50:48' }
  ]
};

module.exports = {
  query,
  initDB,
  isLiveDB: () => isConnected,
  memoryStore
};
