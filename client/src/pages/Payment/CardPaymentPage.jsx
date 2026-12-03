import React from 'react';
import { Link } from 'react-router-dom';

const CardPaymentPage = () => (
  <main style={{ maxWidth: 640, margin: '100px auto', padding: 24 }}>
    <h1>Card payments are currently unavailable</h1>
    <p>Please choose cash on delivery or bank transfer at checkout.</p>
    <Link to="/checkout">Return to checkout</Link>
  </main>
);

export default CardPaymentPage;
