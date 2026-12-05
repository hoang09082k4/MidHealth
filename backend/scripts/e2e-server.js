process.env.NODE_ENV = 'test';
const { startServer } = await import('../src/server.js');
startServer({ runBackgroundWorkers: false });
