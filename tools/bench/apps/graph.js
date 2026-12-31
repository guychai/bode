'use strict';
// GraphQL by Apollo: nested objects, lists, variables, a mutation.
const { ApolloServer } = require('@apollo/server'), { startStandaloneServer } = require('@apollo/server/standalone'), { products, find } = require('./data');
const typeDefs = `
  type Author { id: ID!, name: String!, mail: String, products(first: Int = 3): [Product!]! }
  type Product { id: ID!, name: String!, price: Float!, stock: Int, tags: [String!]!, text: String, author: Author! }
  type Query { products(first: Int = 10, tag: String): [Product!]!, product(id: ID!): Product }
  input Change { id: ID!, stock: Int! }
  type Mutation { change(to: Change!): Product }`;
const resolvers = {
  Query: { products: (_, { first, tag }) => products.filter((p) => tag == null || p.tags.includes(tag)).slice(0, first), product: async (_, { id }) => find(id) },
  Mutation: { change: (_, { to }) => { const p = find(to.id); p.stock = to.stock; return p; } },
  Author: { products: async (a, { first }) => products.filter((p) => p.author.id === a.id).slice(0, first) },
};
startStandaloneServer(new ApolloServer({ typeDefs, resolvers }), { listen: { port: 0, host: '127.0.0.1' } }).then(({ url }) => console.log(new URL(url).port));
