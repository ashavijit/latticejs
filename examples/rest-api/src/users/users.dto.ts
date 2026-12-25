import { coerce, dto, integer, string, uuid } from "@latticejs/data"

export const CreateUser = dto(
  {
    name: string().min(2),
    email: string().min(3),
  },
  { name: "CreateUser" },
)

export const UpdateUser = dto(
  {
    name: string().min(2).optional(),
    email: string().min(3).optional(),
  },
  { name: "UpdateUser" },
)

export const UserParams = dto({ id: uuid() }, { name: "UserParams" })

export const ListUsersQuery = dto(
  {
    limit: coerce.number().min(1).max(100).optional(),
    offset: coerce.number().min(0).optional(),
  },
  { name: "ListUsersQuery" },
)

export const User = dto(
  {
    id: uuid(),
    name: string(),
    email: string(),
  },
  { name: "User" },
)

export const UserList = dto(
  {
    total: integer(),
    items: string().optional(),
  },
  { name: "UserList" },
)
