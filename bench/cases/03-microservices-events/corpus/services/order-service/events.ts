// order-service: Kafka producer and consumer (kafkajs). Excerpt.
import { Kafka } from 'kafkajs'
import { orders } from './db'

const kafka = new Kafka({ clientId: 'order-service', brokers: process.env.KAFKA_BROKERS!.split(',') })
const producer = kafka.producer()
const consumer = kafka.consumer({ groupId: 'orders' })

// Called by POST /orders once the JWT is verified and prices are checked with catalog-service.
export async function publishOrderPlaced(order: { id: string; customerId: string; lines: unknown[]; totalCents: number }) {
  await producer.send({ topic: 'order.placed', messages: [{ key: order.id, value: JSON.stringify(order) }] })
}

// The order is confirmed when both the payment and the stock reservation arrived.
export async function runConsumer() {
  await consumer.subscribe({ topics: ['payment.completed', 'stock.reserved'] })
  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      const { orderId } = JSON.parse(message.value!.toString())
      const order = await orders.markStep(orderId, topic === 'payment.completed' ? 'paid' : 'reserved')
      if (order.paid && order.reserved) {
        await producer.send({ topic: 'order.confirmed', messages: [{ key: orderId, value: JSON.stringify({ orderId }) }] })
      }
    },
  })
}
