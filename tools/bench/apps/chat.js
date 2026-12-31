'use strict';
// socket.io with compression: rooms, messages to all in a room, answers.
const { Server } = require('socket.io'), { products, listen } = require('./data');
const server = require('node:http').createServer(), io = new Server(server, { perMessageDeflate: { threshold: 256 }, transports: ['websocket'] });
io.on('connection', (socket) => {
  const { room } = socket.handshake.query;
  socket.join(room);
  socket.on('say', (message, done) => { socket.to(room).emit('said', { from: socket.id, ...message }); done({ ok: true, at: message.at }); });
  socket.on('history', ({ count }, done) => done(products.slice(0, count)));
});
listen(server);
