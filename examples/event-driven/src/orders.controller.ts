import { array } from "latticejs-data"
import { Contract, type ContractContext, Controller, Get, NotFound, Post } from "latticejs-http"
import {
  CreateOrderDto,
  OrderDto,
  OrderParamsDto,
  OrderStatsDto,
  OutboxEntryDto,
} from "./contracts.js"
import { OrdersService } from "./orders.service.js"

@Controller("/orders")
export class OrdersController {
  static deps = [OrdersService]

  constructor(private readonly orders: OrdersService) {}

  @Get()
  @Contract({ response: array(OrderDto) })
  list() {
    return this.orders.listAll()
  }

  @Get("/stats")
  @Contract({ response: OrderStatsDto })
  stats() {
    return this.orders.getStats()
  }

  @Get("/outbox/pending")
  @Contract({ response: array(OutboxEntryDto) })
  pendingOutbox() {
    return this.orders.pendingOutbox()
  }

  @Post()
  @Contract({ body: CreateOrderDto, response: OrderDto })
  create(ctx: ContractContext<{ body: typeof CreateOrderDto }>) {
    return this.orders.createOrder(ctx.request.body)
  }

  @Get("/:id")
  @Contract({ params: OrderParamsDto, response: OrderDto })
  async findOne(ctx: ContractContext<{ params: typeof OrderParamsDto }>) {
    const order = await this.orders.findById(ctx.request.params.id)
    if (order === undefined) throw new NotFound("Order not found")
    return order
  }
}
