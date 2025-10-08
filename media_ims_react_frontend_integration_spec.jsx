# Media Ims — React Frontend + Integration Spec

*(Existing frontend, backend, and worker details preserved above)*

---

## Orchestration: docker-compose with Frontend, Backend, Worker, Postgres, Redis, Bull Board (Protected)

This section provides a `docker-compose.yml` file to run the full stack:
- **Frontend** (React + Vite + TypeScript)
- **Node/Express backend**
- **ffmpeg/ffprobe worker**
- **Postgres database**
- **Redis** queue for job scheduling
- **Bull Board UI** for monitoring queue status (with Basic Auth)

### docker-compose.yml

```yaml
version: '3.9'
services:
  postgres:
    image: postgres:15
    container_name: mediaims-postgres
    restart: always
    environment:
      POSTGRES_USER: mediaims
      POSTGRES_PASSWORD: mediaims
      POSTGRES_DB: mediaims
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7
    container_name: mediaims-redis
    restart: always
    ports:
      - "6379:6379"

  backend:
    build: ./backend
    container_name: mediaims-backend
    restart: always
    depends_on:
      - postgres
      - redis
    ports:
      - "4000:4000"
    environment:
      DATABASE_URL: postgres://mediaims:mediaims@postgres:5432/mediaims
      REDIS_URL: redis://redis:6379
      PORT: 4000
    volumes:
      - ./backend:/app

  worker:
    build: ./worker
    container_name: mediaims-worker
    restart: always
    depends_on:
      - postgres
      - redis
    environment:
      DATABASE_URL: postgres://mediaims:mediaims@postgres:5432/mediaims
      REDIS_URL: redis://redis:6379
      TMP_DIR: /tmp/mediaims
    volumes:
      - ./worker:/app

  bullboard:
    build: ./bullboard
    container_name: mediaims-bullboard
    restart: always
    depends_on:
      - redis
    ports:
      - "3001:3001"
    environment:
      REDIS_URL: redis://redis:6379
      BULLBOARD_USER: admin
      BULLBOARD_PASS: password123

  frontend:
    build: ./frontend
    container_name: mediaims-frontend
    restart: always
    depends_on:
      - backend
    ports:
      - "5173:5173"
    environment:
      VITE_API_URL: http://localhost:4000

volumes:
  pgdata:
```

Run everything:
```bash
docker-compose up --build
```

---

## Frontend Setup (React + Vite + TypeScript)

Create a new folder `frontend` and initialize with Vite:
```bash
mkdir frontend && cd frontend
npm create vite@latest . -- --template react-ts
npm install
```

### `frontend/Dockerfile`
```Dockerfile
# Stage 1: Build
FROM node:18 AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

# Stage 2: Serve
FROM node:18
WORKDIR /app
RUN npm install -g serve
COPY --from=build /app/dist ./dist
EXPOSE 5173
CMD ["serve", "-s", "dist", "-l", "5173"]
```

### `frontend/package.json`
```json
{
  "name": "mediaims-frontend",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "@types/react": "^18.2.0",
    "@types/react-dom": "^18.2.0",
    "typescript": "^5.0.0",
    "vite": "^5.0.0",
    "@vitejs/plugin-react": "^4.2.0"
  }
}
```

### `frontend/tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ESNext",
    "useDefineForClassFields": true,
    "lib": ["DOM", "DOM.Iterable", "ESNext"],
    "allowJs": false,
    "skipLibCheck": true,
    "esModuleInterop": false,
    "allowSyntheticDefaultImports": true,
    "strict": true,
    "forceConsistentCasingInFileNames": true,
    "module": "ESNext",
    "moduleResolution": "Node",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx"
  },
  "include": ["src"]
}
```

### `frontend/vite.config.ts`
```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true
  }
});
```

### `frontend/src/main.tsx`
```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

### `frontend/src/App.tsx`
```tsx
function App() {
  return (
    <div style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
      <h1>Media IMS Frontend</h1>
      <p>Connected to backend at {import.meta.env.VITE_API_URL}</p>
    </div>
  );
}

export default App;
```

---

## Bull Board UI Setup (with Basic Auth)

Create a folder `bullboard` with a simple Express server that serves Bull Board and uses Basic Auth.

### `bullboard/Dockerfile`
```Dockerfile
FROM node:18
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
CMD ["node", "server.js"]
```

### `bullboard/package.json`
```json
{
  "name": "bullboard-ui",
  "version": "1.0.0",
  "main": "server.js",
  "license": "MIT",
  "dependencies": {
    "bullmq": "^5.10.0",
    "@bull-board/express": "^5.1.1",
    "express": "^4.18.2",
    "basic-auth": "^2.0.1"
  }
}
```

### `bullboard/server.js`
```javascript
const express = require('express');
const basicAuth = require('basic-auth');
const { createBullBoard } = require('@bull-board/api');
const { BullMQAdapter } = require('@bull-board/api/bullMQAdapter');
const { ExpressAdapter } = require('@bull-board/express');
const { Queue } = require('bullmq');

const app = express();

// Basic Auth Middleware
const auth = (req, res, next) => {
  const user = basicAuth(req);
  const validUser = process.env.BULLBOARD_USER || 'admin';
  const validPass = process.env.BULLBOARD_PASS || 'password123';
  if (!user || user.name !== validUser || user.pass !== validPass) {
    res.set('WWW-Authenticate', 'Basic realm="Bull Board"');
    return res.status(401).send('Authentication required.');
  }
  next();
};

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/');

const queue = new Queue('processQueue', { connection: { url: process.env.REDIS_URL } });

createBullBoard({
  queues: [new BullMQAdapter(queue)],
  serverAdapter: serverAdapter,
});

app.use('/', auth, serverAdapter.getRouter());

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Bull Board running on port ${PORT} (with Basic Auth)`));
```

Access the UI:
👉 http://localhost:3001 (Username: `admin`, Password: `password123` — configurable via environment variables)

---

### ✅ Summary
- `docker-compose.yml` orchestrates **Frontend**, **Backend**, **Worker**, **Postgres**, **Redis**, and **Bull Board**.
- **Frontend** built with **Vite + React + TypeScript** avoids `.tsx` parsing issues.
- **Bull Board** is protected with Basic Auth.
- Credentials configurable via `BULLBOARD_USER` and `BULLBOARD_PASS`.

Run everything:
```bash
docker-compose up --build
```

Visit:
- Frontend: [http://localhost:5173](http://localhost:5173)
- Backend: [http://localhost:4000](http://localhost:4000)
- Bull Board: [http://localhost:3001](http://localhost:3001)
