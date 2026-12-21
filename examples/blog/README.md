# Example 3: Blog with Users, Posts, and Comments

This example defines a multi-file blog schema graph:
- [`user.schema.json`](user.schema.json)
- [`post.schema.json`](post.schema.json) (`authorId` -> `User` with `many-to-one` + `cascadeDelete`)
- [`comment.schema.json`](comment.schema.json) (`postId` -> `Post` and `authorId` -> `User` with `many-to-one` + `cascadeDelete`)

## Generate All Targets

```bash
node packages/cli/dist/cli.js generate -i examples/blog -o ./generated/blog --all
```

## Verified Output Excerpts

**PostgreSQL (`comment.sql`):**
```sql
CREATE TABLE comments (
  id UUID PRIMARY KEY,
  content VARCHAR(2000) NOT NULL,
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
```

*(Note: When executing the generated `.sql` files in PostgreSQL, run `user.sql` first, then `post.sql`, then `comment.sql` so referenced tables exist.)*

**TypeScript (`comment.types.ts`):**
```ts
export interface Post {
  /** @x-schema-cast primaryKey */
  id: string;
  title: string;
  /** @x-schema-cast dbType=TEXT */
  body: string;
  /** @default false */
  published?: boolean;
  /** @x-schema-cast relationship=many-to-one, cascadeDelete */
  authorId: User;
}

export interface User {
  /** @x-schema-cast primaryKey */
  id: string;
  /** @x-schema-cast unique */
  username: string;
  /** @x-schema-cast unique */
  email: string;
}

/** @x-schema-cast tableName=comments, timestamps */
export interface Comment {
  /** @x-schema-cast primaryKey */
  id: string;
  content: string;
  /** @x-schema-cast relationship=many-to-one, cascadeDelete */
  postId: Post;
  /** @x-schema-cast relationship=many-to-one, cascadeDelete */
  authorId: User;
}
```
