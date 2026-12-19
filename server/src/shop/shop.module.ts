import { Module } from '@nestjs/common'
import { ShopController } from './shop.controller'
import { PinService } from './pin.service'

// Панель управления (AdminModule) объявлена глобальной — PharmaciesService берётся оттуда
@Module({
  controllers: [ShopController],
  providers: [PinService],
  exports: [PinService],
})
export class ShopModule {}
