import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { columnNumber } from '../column-number';

/**
 * Historique — trajet effectué par l'utilisateur
 * Diagramme classes §4.2 Dossier Technique
 */
@Entity('history')
export class History {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column()
  from: string;

  @Column()
  to: string;

  @Column()
  mode: string;

  @Column({ name: 'mode_color' })
  modeColor: string;

  @Column({ type: 'varchar', length: 255 })
  duration: string;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: columnNumber,
  })
  co2: number;

  @Column({ name: 'trip_date', type: 'timestamp' })
  tripDate: Date;

  @Column({
    name: 'origin_lat',
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: columnNumber,
  })
  originLat: number | null;

  @Column({
    name: 'origin_lon',
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: columnNumber,
  })
  originLon: number | null;

  @Column({
    name: 'dest_lat',
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: columnNumber,
  })
  destLat: number | null;

  @Column({
    name: 'dest_lon',
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: columnNumber,
  })
  destLon: number | null;
}
