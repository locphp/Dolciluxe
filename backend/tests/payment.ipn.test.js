const crypto = require('crypto');

process.env.VNP_HASHSECRET = 'test-secret';
jest.mock('../models/order.model');
jest.mock('../utils/sendOrderConfirmationEmail', () => ({
    sendOrderConfirmationEmail: jest.fn().mockResolvedValue(),
}));

const Order = require('../models/order.model');
const { sendOrderConfirmationEmail } = require('../utils/sendOrderConfirmationEmail');
const { handleVnpIpn } = require('../services/payment.service');

const ID = '507f1f77bcf86cd799439011';
const order = { paymentMethod: 'VNPAY', paymentStatus: 'pending', orderStatus: 'pending', totalPrice: 250000 };

const ipn = (override = {}) => {
    const data = {
        vnp_Amount: '25000000', vnp_OrderInfo: 'Thanh toan don hang', vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00', vnp_TxnRef: ID, ...override,
    };
    const sorted = Object.fromEntries(Object.entries(data).sort(([a], [b]) => a.localeCompare(b)));
    const vnp_SecureHash = crypto.createHmac('sha512', 'test-secret')
        .update(new URLSearchParams(sorted).toString()).digest('hex');
    return { ...data, vnp_SecureHash };
};

beforeEach(() => {
    jest.clearAllMocks();
    Order.findById.mockResolvedValue({ ...order });
    Order.findOneAndUpdate.mockResolvedValue({});
});

const expectCode = async (params, code) => {
    expect((await handleVnpIpn(params)).RspCode).toBe(code);
};

test('valid payment: updates once and sends email', async () => {
    await expectCode(ipn(), '00');
    expect(Order.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(sendOrderConfirmationEmail).toHaveBeenCalledTimes(1);
});

test('tampered data is rejected', async () => {
    await expectCode({ ...ipn(), vnp_Amount: '100' }, '97');
});

test('unknown order', async () => {
    Order.findById.mockResolvedValue(null);
    await expectCode(ipn(), '01');
});

test('wrong amount does not update', async () => {
    await expectCode(ipn({ vnp_Amount: '100' }), '04');
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
});

test('already paid', async () => {
    Order.findById.mockResolvedValue({ ...order, paymentStatus: 'paid' });
    await expectCode(ipn(), '02');
    expect(sendOrderConfirmationEmail).not.toHaveBeenCalled();
});

test('concurrent duplicate sends no email', async () => {
    Order.findOneAndUpdate.mockResolvedValue(null);
    await expectCode(ipn(), '02');
    expect(sendOrderConfirmationEmail).not.toHaveBeenCalled();
});

test('failed payment keeps order pending', async () => {
    await expectCode(ipn({ vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }), '00');
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
});
