'use strict';
// NestJS as its compiler leaves it: controllers, injected services, a guard, an interceptor, validated bodies.
require('reflect-metadata');
const { Module, Controller, Get, Post, Param, Query, Body, Injectable, ParseIntPipe, ValidationPipe, UseGuards, UseInterceptors, NotFoundException } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core'), { IsString, IsInt, Min, IsArray, ArrayMaxSize, IsOptional } = require('class-validator'), { Type } = require('class-transformer'), { map } = require('rxjs');
const data = require('./data');
// what tsc writes for decorators
function decorate(decorators, target, key) {
  const d = key === undefined ? undefined : Object.getOwnPropertyDescriptor(target, key);
  for (const f of decorators.reverse()) f(target, key, d);
  if (d !== undefined) Object.defineProperty(target, key, d);
}
const types = (target, key, list) => Reflect.defineMetadata('design:paramtypes', list, target, key);
class Order { }
decorate([IsInt(), Min(1), Type(() => Number)], Order.prototype, 'product');
decorate([IsInt(), Min(1), Type(() => Number)], Order.prototype, 'count');
decorate([IsString(), IsOptional()], Order.prototype, 'note');
decorate([IsArray(), ArrayMaxSize(5), IsString({ each: true })], Order.prototype, 'tags');
class Products {
  list(from, count) { return data.products.slice(from, from + count); }
  async find(id) { const p = data.find(id); if (p === undefined) throw new NotFoundException(`no product ${id}`); return p; }
}
decorate([Injectable()], Products);
class Orders {
  constructor(products) { this.products = products; this.sold = 0; }
  async add(order) { const p = await this.products.find(order.product); this.sold += order.count; return { ...order, name: p.name, total: p.price * order.count }; }
}
types(Orders, undefined, [Products]);
decorate([Injectable()], Orders);
class Guard { canActivate(context) { return context.switchToHttp().getRequest().headers['x-key'] === 'open'; } }
decorate([Injectable()], Guard);
class Wrap { intercept(context, next) { return next.handle().pipe(map((data) => ({ data, by: context.getHandler().name }))); } }
decorate([Injectable()], Wrap);
class Shop {
  constructor(products, orders) { this.products = products; this.orders = orders; }
  list(from, count) { return this.products.list(from, count); }
  one(id) { return this.products.find(id); }
  order(body) { return this.orders.add(body); }
}
types(Shop, undefined, [Products, Orders]);
Query('from', ParseIntPipe)(Shop.prototype, 'list', 0); Query('count', ParseIntPipe)(Shop.prototype, 'list', 1); types(Shop.prototype, 'list', [Number, Number]);
Param('id', ParseIntPipe)(Shop.prototype, 'one', 0); types(Shop.prototype, 'one', [Number]);
Body()(Shop.prototype, 'order', 0); types(Shop.prototype, 'order', [Order]);
decorate([Get()], Shop.prototype, 'list'); decorate([Get(':id')], Shop.prototype, 'one'); decorate([Post('orders'), UseGuards(Guard)], Shop.prototype, 'order');
decorate([Controller('products'), UseInterceptors(Wrap)], Shop);
class App { }
decorate([Module({ controllers: [Shop], providers: [Products, Orders] })], App);
(async () => {
  const app = await NestFactory.create(App, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  console.log(app.getHttpServer().address().port);
})();
