# Example 1: User Authentication System

This example defines an `AuthUser` model in [`auth_user.schema.json`](auth_user.schema.json) with:
- UUID primary key (`id`)
- Unique `email` (`maxLength: 255`)
- `passwordHash` (`minLength: 60`)
- `role` and `status` enums with defaults
- `timestamps: true`, `softDelete: true`, and a named compound unique index (`idx_auth_users_email_status`)

## Generate All Targets

```bash
node packages/cli/dist/cli.js generate -i examples/auth/auth_user.schema.json -o ./generated/auth
```

Generated files:
- `auth_user.types.ts`
- `auth_user.zod.ts`
- `auth_user.model.ts`
- `auth_user.sql`

## Verified Output Excerpts

**PostgreSQL (`auth_user.sql`):**
```sql
CREATE TABLE auth_users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR NOT NULL,
  role VARCHAR CHECK (role IN ('admin', 'member', 'viewer')) DEFAULT 'member',
  status VARCHAR CHECK (status IN ('active', 'suspended')) DEFAULT 'active',
  email_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX idx_auth_users_email_status ON auth_users (email, status);
```

**Mongoose (`auth_user.model.ts`):**
```ts
import { Schema } from 'mongoose';

/** Authenticated user account */
export const AuthUserSchema = new Schema({
  // primaryKey | format: uuid
  id: { type: String, required: true, unique: true },
  // format: email
  email: { type: String, required: true, unique: true, maxlength: 255 },
  passwordHash: { type: String, required: true, minlength: 60 },
  role: { type: String, default: 'member', enum: ['admin', 'member', 'viewer'] },
  status: { type: String, default: 'active', enum: ['active', 'suspended'] },
  emailVerified: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
}, { collection: 'auth_users', timestamps: true, strict: true });

AuthUserSchema.index({ email: 1, status: 1 }, { unique: true, name: 'idx_auth_users_email_status' });
```
