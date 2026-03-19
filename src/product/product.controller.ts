import { Controller, Get, Post, Body, UnauthorizedException } from '@nestjs/common';
import { ProductService } from './product.service';
import { Product } from '../../generated/prisma';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { VerifyPurchaseDto } from '../subscription/dto/verify-purchase.dto';
import { IsPublic } from 'src/common/decorators/is-public.decorator';

@Controller('product')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  /**
   * Récupère tous les produits disponibles (packs de coins)
   * Endpoint public pour que l'app puisse afficher les produits avant connexion
   */
  @IsPublic()
  @Get()
  async getAllProducts(): Promise<Product[]> {
    return this.productService.getAllProducts();
  }

  /**
   * Vérifie et effectue l'achat d'un produit (pack de coins)
   */
  @Post('purchase')
  async purchaseProduct(
    @CurrentUser() user: any,
    @Body() dto: VerifyPurchaseDto
  ): Promise<{ success: boolean; coinsAdded: number }> {
    if (!user || !user.userId) throw new UnauthorizedException('Utilisateur non connecté');

    return this.productService.verifyAndPurchaseProduct(user.userId, dto);
  }
}
