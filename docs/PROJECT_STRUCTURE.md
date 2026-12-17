# Easy-to-understand folder structure

## Frontend
- `app/` — pages and global styles
- `components/` — reusable UI pieces, each component in its own file
- `constants/` — fixed frontend data/settings
- `types/` — TypeScript data shapes
- `services/` — API request functions (add as features are built)
- `hooks/` — reusable React hooks (add as features are built)

## Backend
- `config/` — database and environment setup
- `constants/` — fixed values such as order statuses
- `models/` — MongoDB collections/schemas
- `controllers/` — request handling logic
- `routes/` — API URL definitions
- `middleware/` — shared request checks and error handling
- `services/` — business rules (add per feature)
- `validators/` — request validation (add per feature)

## Rule
Keep one main responsibility per file. For example, do not put all database models, API routes,
and business logic into `server.ts`. Put each feature in its own file and use clear names.
