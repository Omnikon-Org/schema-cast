# Practical Examples

Complete, verified examples are located in the [`examples/`](../examples) directory:

1. **[User Authentication System](../examples/auth/README.md)** (`examples/auth/auth_user.schema.json`)
   - UUID primary key, unique email, password hash, role enum with default, timestamps, soft delete, and compound index.
2. **[E-Commerce Product & Category System](../examples/ecommerce/README.md)** (`examples/ecommerce/category.schema.json`, `examples/ecommerce/product.schema.json`)
   - Relative `$ref` between `Product` and `Category`, `many-to-one` relationship, numeric constraints (`minimum`, `maximum`), `maxLength`, `additionalProperties: false`, and indexes.
3. **[Blog with Users, Posts, and Comments](../examples/blog/README.md)** (`examples/blog/user.schema.json`, `examples/blog/post.schema.json`, `examples/blog/comment.schema.json`)
   - Multi-file schema graph with `many-to-one` relationships, `cascadeDelete`, `one-to-many` metadata, and `many-to-many` join-table generation.

Each example folder includes the input JSON Schema files, exact CLI commands, and verified generated outputs.
