import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'users' })
export class User {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ type: 'citext', unique: true })
  email!: string;

  /** Nunca sale del servidor: conviértelo a un tipo de respuesta antes de devolverlo. */
  @Column({ name: 'password_hash', type: 'text', select: false })
  passwordHash!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', nullable: true })
  phone!: string | null;

  /** Lo pone el administrador de la plataforma: la cuenta no puede entrar ni usar la app. */
  @Column({ name: 'disabled_at', type: 'timestamptz', nullable: true })
  disabledAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

/** Le indica a @nestjs/authentication qué devuelven `@CurrentUser()` y los proveedores. */
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
  }
}
