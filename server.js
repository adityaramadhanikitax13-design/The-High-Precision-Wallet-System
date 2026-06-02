const express = require('express');
const walletRoutes = require('./walletRoutes');

const app = express();
app.use(express.json());

app.use('/wallet', walletRoutes);

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Wallet system running on port ${PORT}`);
});