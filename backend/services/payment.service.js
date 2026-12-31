const Order = require('../models/order.model');
const crypto = require('crypto');
const moment = require('moment');
const mongoose = require('mongoose');

const { vnp_TmnCode, vnp_HashSecret, vnp_Url, vnp_ReturnUrl, vnp_IpnUrl } = require('../configs/vnpay.config');
const { sendOrderConfirmationEmail } = require('../utils/sendOrderConfirmationEmail');

const createPaymentUrl = async (orderId, userId) => {
    const order = await Order.findById(orderId);

    if (!order) throw new Error('Order not found');
    if (order.user.toString() !== userId) throw new Error('Not authorized');
    if (order.paymentMethod !== 'VNPAY') throw new Error('This order is not paid with VNPAY');
    if (order.paymentStatus === 'paid') throw new Error('This order has already been paid');

    const vnp_Params = {
        vnp_Version: '2.1.0',
        vnp_Command: 'pay',
        vnp_TmnCode: vnp_TmnCode,
        vnp_Locale: 'vn',
        vnp_CurrCode: 'VND',
        vnp_TxnRef: order._id.toString(),
        vnp_OrderInfo: `Thanh-toan-don-hang-${order._id}`,
        vnp_OrderType: 'other',
        vnp_Amount: order.totalPrice * 100,
        vnp_ReturnUrl: vnp_ReturnUrl,
        vnp_IpAddr: "127.0.0.1",
        vnp_CreateDate: moment().format('YYYYMMDDHHmmss'),
    };

    const redirectUrl = new URL(vnp_Url);

    // Sắp xếp và append vào URL
    Object.entries(vnp_Params)
        .sort(([key1], [key2]) => key1.localeCompare(key2))
        .forEach(([key, value]) => {
            if (value) {
                redirectUrl.searchParams.append(key, value.toString());
            }
        });

    // Tạo secure hash
    const hmac = crypto.createHmac('sha512', vnp_HashSecret);
    const signed = hmac
        .update(Buffer.from(redirectUrl.search.slice(1), 'utf-8'))
        .digest('hex');

    redirectUrl.searchParams.append('vnp_SecureHash', signed);

    return redirectUrl.toString();
};

const handleReturn = async (vnpParams) => {
    if (!isValidSignature(vnpParams)) {
        return { success: false, message: 'Invalid signature' };
    }

    const success = vnpParams['vnp_ResponseCode'] === '00' && vnpParams['vnp_TransactionStatus'] === '00';

    return {
        success,
        orderId: vnpParams['vnp_TxnRef'],
        transactionId: vnpParams['vnp_TransactionNo'],
        amount: Number(vnpParams['vnp_Amount']) / 100,
        bankCode: vnpParams['vnp_BankCode'],
        payDate: vnpParams['vnp_PayDate'],
        message: success ? 'Payment successful' : 'Payment failed'
    };
};

const isValidSignature = (vnpParams) => {
    const { vnp_SecureHash, vnp_SecureHashType, ...data } = vnpParams;
    // Encode giống hệt lúc tạo URL thanh toán
    const signData = new URLSearchParams(sortObject(data)).toString();
    const signed = crypto.createHmac('sha512', vnp_HashSecret).update(signData, 'utf-8').digest('hex');
    return vnp_SecureHash === signed;
};

const handleVnpIpn = async (vnpParams) => {
    if (!isValidSignature(vnpParams)) {
        return { RspCode: '97', Message: 'Invalid signature' };
    }

    const orderId = vnpParams.vnp_TxnRef;
    const order = mongoose.isValidObjectId(orderId) ? await Order.findById(orderId) : null;

    if (!order || order.paymentMethod !== 'VNPAY') {
        return { RspCode: '01', Message: 'Order not found' };
    }
    if (Number(vnpParams.vnp_Amount) !== Math.round(order.totalPrice * 100)) {
        return { RspCode: '04', Message: 'Invalid amount' };
    }
    if (order.paymentStatus === 'paid') {
        return { RspCode: '02', Message: 'Order already confirmed' };
    }

    // Giao dịch thất bại: ghi nhận đã nhận IPN, giữ đơn ở pending
    if (vnpParams.vnp_ResponseCode !== '00' || vnpParams.vnp_TransactionStatus !== '00') {
        return { RspCode: '00', Message: 'Confirm Success' };
    }

    // Cập nhật có điều kiện: 2 IPN đến cùng lúc thì chỉ 1 cái thành công
    const updated = await Order.findOneAndUpdate(
        { _id: orderId, paymentStatus: 'pending' },
        {
            $set: {
                paymentStatus: 'paid',
                ...(order.orderStatus === 'pending' && { orderStatus: 'processing' }),
                paymentResult: {
                    vnp_TransactionNo: vnpParams.vnp_TransactionNo,
                    vnp_BankCode: vnpParams.vnp_BankCode,
                    vnp_PayDate: vnpParams.vnp_PayDate,
                    vnp_ResponseCode: vnpParams.vnp_ResponseCode,
                    vnp_Amount: vnpParams.vnp_Amount,
                },
            },
        },
        { new: true }
    );

    if (!updated) {
        return { RspCode: '02', Message: 'Order already confirmed' };
    }

    // Không await: lỗi gửi mail không được làm hỏng phản hồi IPN
    sendOrderConfirmationEmail(orderId, vnpParams.vnp_TransactionNo)
        .catch((err) => console.error('Send confirmation email failed:', err));

    return { RspCode: '00', Message: 'Confirm Success' };
};

const sortObject = (obj) => {
    const sorted = {};
    const keys = Object.keys(obj).sort();
    for (const key of keys) {
        sorted[key] = obj[key];
    }
    return sorted;
};

module.exports = {
    createPaymentUrl, handleReturn, handleVnpIpn
};
