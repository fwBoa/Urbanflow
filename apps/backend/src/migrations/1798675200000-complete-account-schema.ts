import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ces tables et colonnes n'existaient que là où `synchronize` ou une commande
 * à la main les avait créées : sur une base neuve, connexion, alertes, push et
 * mot de passe oublié échouaient. Sans effet là où elles existent déjà.
 */
export class CompleteAccountSchema1798675200000 implements MigrationInterface {
  name = 'CompleteAccountSchema1798675200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS role VARCHAR NOT NULL DEFAULT 'user',
        ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP
    `);
    await queryRunner.query(`
      ALTER TABLE notifications
        ADD COLUMN IF NOT EXISTS external_alert_id VARCHAR(255)
    `);
    // Durée « 28 min » dans une colonne d'entiers, et trajets à plusieurs
    // correspondances trop longs pour 50 caractères : l'enregistrement échouait.
    for (const table of ['favorites', 'history']) {
      await queryRunner.query(`
        ALTER TABLE ${table}
          ALTER COLUMN duration TYPE VARCHAR(255),
          ALTER COLUMN mode TYPE VARCHAR(255)
      `);
    }
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash VARCHAR NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        used_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(): Promise<void> {
    // Rien : tables et colonnes pouvaient exister avant, avec leurs données.
  }
}
