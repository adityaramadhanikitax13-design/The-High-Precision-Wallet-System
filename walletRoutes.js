const express = require('express');
const db = require('./database');
const Decimal = require('decimal.js-light');
const crypto = require('crypto');

const router = express.Router();

// Helper: Generate unique reference ID
function generateRefId() {
  return crypto.randomBytes(16).toString('hex');
}

// Helper: Get current balance for a user
async function getBalance(userId) {
  return new Promise((resolve, reject) => {
    db.get(
      `SELECT COALESCE(SUM(CAST(amount AS DECIMAL(20,4))), 0) as balance 
       FROM ledger 
       WHERE user_id = ?`,
      [userId],
      (err, row) => {
        if (err) reject(err);
        else resolve(new Decimal(row.balance));
      }
    );
  });
}

// POST /wallet/deposit
router.post('/deposit', async (req, res) => {
  const { user_id, amount } = req.body;
  
  // Validation
  if (!user_id || !amount) {
    return res.status(400).json({ error: 'user_id and amount are required' });
  }
  
  let depositAmount;
  try {
    depositAmount = new Decimal(amount);
    if (depositAmount.isNegative() || depositAmount.isZero()) {
      return res.status(400).json({ error: 'Amount must be positive' });
    }
    if (depositAmount.decimalPlaces() > 4) {
      return res.status(400).json({ error: 'Max 4 decimal places allowed' });
    }
  } catch (e) {
    return res.status(400).json({ error: 'Invalid amount format' });
  }
  
  const referenceId = generateRefId();
  
  // Use transaction to prevent race condition
  db.serialize(async () => {
    db.run('BEGIN TRANSACTION');
    
    try {
      // Check if reference already exists (idempotency)
      const existing = await new Promise((resolve, reject) => {
        db.get('SELECT id FROM ledger WHERE reference_id = ?', [referenceId], (err, row) => {
          if (err) reject(err);
          else resolve(row);
        });
      });
      
      if (existing) {
        db.run('ROLLBACK');
        return res.status(409).json({ error: 'Duplicate transaction detected' });
      }
      
      // Insert ledger entry
      await new Promise((resolve, reject) => {
        db.run(
          `INSERT INTO ledger (user_id, type, amount, reference_id)
           VALUES (?, 'deposit', ?, ?)`,
          [user_id, depositAmount.toString(), referenceId],
          function(err) {
            if (err) reject(err);
            else resolve(this.lastID);
          }
        );
      });
      
      db.run('COMMIT');
      
      const newBalance = await getBalance(user_id);
      res.status(201).json({
        message: 'Deposit successful',
        reference_id: referenceId,
        balance: newBalance.toString()
      });
      
    } catch (err) {
      db.run('ROLLBACK');
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
});

// POST /wallet/transfer
router.post('/transfer', async (req, res) => {
  const { from_user_id, to_user_id, amount } = req.body;
  
  if (!from_user_id || !to_user_id || !amount) {
    return res.status(400).json({ error: 'from_user_id, to_user_id, and amount are required' });
  }
  
  if (from_user_id === to_user_id) {
    return res.status(400).json({ error: 'Cannot transfer to self' });
  }
  
  let transferAmount;
  try {
    transferAmount = new Decimal(amount);
    if (transferAmount.isNegative() || transferAmount.isZero()) {
      return res.status(400).json({ error: 'Amount must be positive' });
    }
    if (transferAmount.decimalPlaces() > 4) {
      return res.status(400).json({ error: 'Max 4 decimal places allowed' });
    }
  } catch (e) {
    return res.status(400).json({ error: 'Invalid amount format' });
  }
  
  const referenceId = generateRefId();
  
  db.serialize(async () => {
    db.run('BEGIN TRANSACTION');
    
    try {
      // Check for duplicate reference
      const existing = await new Promise((resolve, reject) => {
        db.get('SELECT id FROM ledger WHERE reference_id = ?', [referenceId], (err, row) => {
          if (err) reject(err);
          else resolve(row);
        });
      });
      
      if (existing) {
        db.run('ROLLBACK');
        return res.status(409).json({ error: 'Duplicate transaction detected' });
      }
      
      // Get current balance of sender
      const senderBalance = await getBalance(from_user_id);
      
      if (senderBalance.lessThan(transferAmount)) {
        db.run('ROLLBACK');
        return res.status(400).json({ error: 'Insufficient balance' });
      }
      
      // Debit from sender
      await new Promise((resolve, reject) => {
        db.run(
          `INSERT INTO ledger (user_id, type, amount, from_user_id, to_user_id, reference_id)
           VALUES (?, 'transfer', ?, ?, ?, ?)`,
          [from_user_id, transferAmount.negated().toString(), from_user_id, to_user_id, referenceId],
          (err) => err ? reject(err) : resolve()
        );
      });
      
      // Credit to receiver
      await new Promise((resolve, reject) => {
        db.run(
          `INSERT INTO ledger (user_id, type, amount, from_user_id, to_user_id, reference_id)
           VALUES (?, 'transfer', ?, ?, ?, ?)`,
          [to_user_id, transferAmount.toString(), from_user_id, to_user_id, referenceId],
          (err) => err ? reject(err) : resolve()
        );
      });
      
      db.run('COMMIT');
      
      const newSenderBalance = await getBalance(from_user_id);
      res.status(201).json({
        message: 'Transfer successful',
        reference_id: referenceId,
        from_balance: newSenderBalance.toString()
      });
      
    } catch (err) {
      db.run('ROLLBACK');
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
});

// GET /wallet/balance/:user_id
router.get('/balance/:user_id', async (req, res) => {
  const { user_id } = req.params;
  
  try {
    const balance = await getBalance(user_id);
    
    // Get transaction history
    const transactions = await new Promise((resolve, reject) => {
      db.all(
        `SELECT id, type, amount, from_user_id, to_user_id, reference_id, created_at
         FROM ledger
         WHERE user_id = ?
         ORDER BY created_at DESC`,
        [user_id],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows);
        }
      );
    });
    
    res.json({
      user_id,
      balance: balance.toString(),
      transactions: transactions.map(t => ({
        ...t,
        amount: t.amount.toString()
      }))
    });
    
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;