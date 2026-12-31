const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');

jest.mock('../services/user.service');
const userService = require('../services/user.service');

process.env.JWT_SECRET = 'test-secret';
const app = express();
app.use(express.json());
app.use('/api/users', require('../routes/user.router'));

const token = jwt.sign({ id: 'user-A', isAdmin: false }, process.env.JWT_SECRET);
const put = (url, body) =>
    request(app).put(url).set('Authorization', `Bearer ${token}`).send(body);

beforeEach(() => {
    jest.resetAllMocks();
    userService.updateUser.mockResolvedValue({ name: 'New' });
});

test('cannot update another user by id', async () => {
    const res = await put('/api/users/user-B', { name: 'Hacked' });
    expect(res.status).toBe(404);
    expect(userService.updateUser).not.toHaveBeenCalled();
});

test('updates only own name/phone, ignores other fields', async () => {
    const res = await put('/api/users/current-user', {
        id: 'user-B', name: 'New', email: 'evil@x.com', isAdmin: true,
    });
    expect(res.status).toBe(200);
    expect(userService.updateUser).toHaveBeenCalledWith('user-A', { name: 'New' });
});

test('rejects invalid phone', async () => {
    const res = await put('/api/users/current-user', { phone: 'abc' });
    expect(res.status).toBe(400);
});

test('requires login', async () => {
    const res = await request(app).put('/api/users/current-user').send({ name: 'x' });
    expect(res.status).toBe(401);
});