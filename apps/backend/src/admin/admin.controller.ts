import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  ParseUUIDPipe,
  Body,
  Query,
  UseGuards,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard, Roles } from '../auth/roles.guard';
import { AdminService } from './admin.service';
import { BroadcastDto, UnlockBadgeDto } from './admin.dto';
import { limitParam, numberParam } from '../query-params';

/**
 * Contrôleur Admin — Réservé aux utilisateurs avec rôle 'admin'
 *
 * Routes disponibles :
 * - GET    /api/admin/dashboard        → Stats globales (utilisateurs, trajets, CO₂)
 * - GET    /api/admin/users            → Liste des utilisateurs
 * - GET    /api/admin/users/:id        → Détail d'un utilisateur
 * - DELETE /api/admin/users/:id        → Supprimer un utilisateur
 * - GET    /api/admin/trips            → Tous les trajets (paginé)
 * - GET    /api/admin/notifications    → Toutes les notifications
 * - POST   /api/admin/broadcast        → Notification globale à tous les utilisateurs
 * - POST   /api/admin/gtfs/reload      → Recharger les données GTFS
 * - GET    /api/admin/gtfs/status      → État des données GTFS
 */
@Controller('admin')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  // ─── Dashboard analytics ────────────────────────────────────────────────

  @Get('dashboard')
  @Roles('admin')
  async getDashboard() {
    return this.adminService.getDashboardStats();
  }

  // ─── Gestion des utilisateurs ───────────────────────────────────────────

  @Get('users')
  @Roles('admin')
  async getAllUsers() {
    return this.adminService.getAllUsers();
  }

  @Get('users/:id')
  @Roles('admin')
  async getUserById(@Param('id', ParseUUIDPipe) id: string) {
    const user = await this.adminService.getUserById(id);
    if (!user) {
      throw new HttpException('Utilisateur non trouvé', HttpStatus.NOT_FOUND);
    }
    return user;
  }

  @Delete('users/:id')
  @Roles('admin')
  async deleteUser(@Param('id', ParseUUIDPipe) id: string) {
    await this.adminService.deleteUser(id);
    return { message: 'Utilisateur supprimé' };
  }

  // ─── Trajets ────────────────────────────────────────────────────────────

  @Get('trips')
  @Roles('admin')
  async getAllTrips(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.adminService.getAllTrips(
      limitParam(limit, 50),
      offset ? numberParam('offset', offset, 0, 1e9) : 0,
    );
  }

  // ─── Notifications ──────────────────────────────────────────────────────

  @Get('notifications')
  @Roles('admin')
  async getAllNotifications() {
    return this.adminService.getAllNotifications();
  }

  @Post('broadcast')
  @Roles('admin')
  async broadcastNotification(@Body() body: BroadcastDto) {
    const count = await this.adminService.broadcastNotification(body);
    return { message: 'Notification envoyée', count };
  }

  // ─── Gestion GTFS ───────────────────────────────────────────────────────

  @Post('gtfs/reload')
  @Roles('admin')
  reloadGtfs() {
    return this.adminService.reloadGtfs();
  }

  @Get('gtfs/status')
  @Roles('admin')
  async getGtfsStatus() {
    return this.adminService.getGtfsStatus();
  }

  // ─── Santé des services & outils de test ─────────────────────────────────

  /**
   * GET /api/admin/services-health → état des sous-systèmes
   * (PostgreSQL, table badges, Navitia PRIM, GTFS). Vue opérateur :
   * détecte les dégradations qui échouent silencieusement ailleurs.
   */
  @Get('services-health')
  @Roles('admin')
  async getServicesHealth() {
    return this.adminService.getServicesHealth();
  }

  /**
   * POST /api/admin/badges/unlock → force le déblocage d'un badge
   * (test de la chaîne notification push + célébration sans attendre
   * les seuils réels). Idempotent : re-forcer ne re-notifie pas.
   * Body : { userId, badgeKey }
   */
  @Post('badges/unlock')
  @Roles('admin')
  async forceBadgeUnlock(@Body() body: UnlockBadgeDto) {
    return this.adminService.forceBadgeUnlock(
      body.userId,
      body.badgeKey,
      body.replay === true,
    );
  }
}
