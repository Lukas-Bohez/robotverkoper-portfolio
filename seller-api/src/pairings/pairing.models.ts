import { Field, Float, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql'
import { RobotStatus } from '../robots/enums/robot-status.enum.js'

export enum PairingStatus {
  WAITING = 'waiting',
  DELIVERED = 'delivered',
}
registerEnumType(PairingStatus, {
  name: 'PairingStatus',
  description:
    'WAITING: nobody has given this simulator a key yet. DELIVERED: here is the key (you get it once).',
})

@ObjectType({ description: 'A simulator that waits for the key of a robot (never its secret)' })
export class WaitingPairing {
  @Field(() => ID)
  id: string

  @Field(() => String, {
    description: 'What the device calls itself, for example Windows-simulator',
  })
  device: string

  @Field(() => String, {
    description: 'A short code the seller sees next to the device, to be sure it is the right one',
  })
  code: string

  @Field(() => Boolean, { description: 'The simulator runs on the same computer as this API' })
  loopback: boolean

  @Field(() => Date)
  createdAt: Date
}

@ObjectType({
  description:
    'What a simulator gets when it announces itself: keep the secret, it proves who asked',
})
export class PairingTicket {
  @Field(() => ID)
  id: string

  @Field(() => String)
  secret: string

  @Field(() => String)
  code: string
}

@ObjectType({ description: 'The answer to a simulator that asks if its key has arrived' })
export class PairingCollection {
  @Field(() => PairingStatus)
  status: PairingStatus

  @Field(() => String, { nullable: true })
  apiKey?: string

  @Field(() => String, { nullable: true })
  robotName?: string

  @Field(() => String, { nullable: true, description: 'Where the robot connects' })
  platformUrl?: string

  @Field(() => RobotStatus, {
    nullable: true,
    description: 'What the app shows about this robot: DEFECT while a defect is open',
  })
  robotStatus?: RobotStatus | null

  @Field(() => String, {
    nullable: true,
    description: 'Why the robot does not work (the summary of the open defect)',
  })
  defect?: string | null

  @Field(() => String, {
    nullable: true,
    description: 'The problem behind the open defect as a code (E-TILT, E-STUCK, E-SHAKE, E-THEFT…) when the robot reported it itself: an app says it in its own language',
  })
  defectCode?: string | null

  @Field(() => Float, { nullable: true, description: 'Where the robot stands (latitude)' })
  lat?: number | null

  @Field(() => Float, { nullable: true, description: 'Where the robot stands (longitude)' })
  lng?: number | null
}

@ObjectType({ description: 'A robot that the simulator on this computer can become' })
export class SimulatorRobot {
  @Field(() => ID)
  id: string

  @Field(() => String)
  name: string

  @Field(() => String, { description: 'The number on the QR code, for example RBT-000212' })
  serial: string

  @Field(() => String, { description: 'FOOD or PARCEL, from its model' })
  kind: string

  @Field(() => Boolean, { nullable: true })
  online?: boolean | null

  @Field(() => Int, { nullable: true })
  battery?: number | null

  @Field(() => RobotStatus, {
    nullable: true,
    description:
      'What the app shows: DEFECT while a defect is open, STOCK in the warehouse, otherwise what the platform last said',
  })
  status?: RobotStatus | null

  @Field(() => ID, { nullable: true, description: 'The open defect of this robot, if it has one' })
  openDefectId?: string | null

  @Field(() => String, {
    nullable: true,
    description: 'Why the robot does not work (the summary of the open defect)',
  })
  defect?: string | null

  @Field(() => String, {
    nullable: true,
    description: 'The problem behind the open defect as a code (E-TILT, E-STUCK, E-SHAKE, E-THEFT…) when the robot reported it itself: an app says it in its own language',
  })
  defectCode?: string | null

  @Field(() => String, { nullable: true, description: 'Where the robot was last seen' })
  address?: string | null

  @Field(() => Float, { nullable: true })
  lat?: number | null

  @Field(() => Float, { nullable: true })
  lng?: number | null
}

@ObjectType({ description: 'A company with the robots a simulator on this computer can become' })
export class SimulatorCompany {
  @Field(() => ID)
  id: string

  @Field(() => String)
  name: string

  @Field(() => String)
  subdomain: string

  @Field(() => [SimulatorRobot])
  robots: SimulatorRobot[]
}

@ObjectType({
  description: 'The key of a robot for the simulator on this computer: shown once, never stored',
})
export class SimulatorConnection {
  @Field(() => String)
  apiKey: string

  @Field(() => String)
  robotName: string

  @Field(() => String, { description: 'Where the robot connects' })
  platformUrl: string
}
