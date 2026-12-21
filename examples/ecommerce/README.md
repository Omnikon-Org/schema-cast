# Example 2: E-Commerce Product & Category System

This example models a `Category` ([`category.schema.json`](category.schema.json)) and `Product` ([`product.schema.json`](product.schema.json)) linked via a relative `$ref` and `x-schema-cast.relationship: "many-to-one"`.

## Generate All Targets

```bash
node packages/cli/dist/cli.js generate -i examples/ecommerce -o ./generated/ecommerce --all
```

Generated files:
- `category.types.ts`, `category.zod.ts`, `category.model.ts`, `category.sql`
- `product.types.ts`, `product.zod.ts`, `product.model.ts`, `product.sql`

## Verified Output Excerpts

**PostgreSQL (`product.sql`):**
```sql
CREATE TABLE products (
  id UUID PRIMARY KEY,
  sku VARCHAR(64) NOT NULL,
  title VARCHAR(200) NOT NULL,
  price_cents INTEGER NOT NULL,
  in_stock BOOLEAN DEFAULT TRUE,
  category_id UUID NOT NULL REFERENCES categories(id),
  tags VARCHAR[],
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_products_sku ON products (sku);
```

**Mongoose (`product.model.ts`):**
```ts
import { Schema } from 'mongoose';

export const ProductSchema = new Schema({
  // primaryKey | format: uuid
  id: { type: String, required: true, unique: true },
  sku: { type: String, required: true, minlength: 3, maxlength: 64 },
  title: { type: String, required: true, maxlength: 200 },
  priceCents: { type: Number, required: true, min: 0 },
  inStock: { type: Boolean, default: true },
  // relationship: many-to-one
  categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
  tags: { type: [String] },
}, { collection: 'products', timestamps: true, strict: true });

ProductSchema.index({ sku: 1 }, { unique: true });
```
