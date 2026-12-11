import { Matches, MaxLength, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator'
import { MAX_UPP } from '../common/piece'

export class CreateProductDto {
  @IsString() name: string
  @IsString() barcode: string
  @IsOptional() @IsString() category?: string
  // Отрицательная цена молча ломает всю денежную часть: такой товар уводит
  // в минус выручку, прибыль и стоимость склада
  @IsOptional() @IsNumber() @Min(0) cost?: number
  @IsOptional() @IsNumber() @Min(0) price?: number
  // Розничная цена В ДОЛЛАРАХ (1.8.37): больше нуля — товар продаётся за доллары и в кассе,
  // и в накладной идёт по курсу; null или 0 — долларовой цены нет, товар обычный сомониевый
  @IsOptional() @IsNumber() @Min(0) priceUsd?: number | null
  // Своя цена ОДНОЙ ШТУКИ (1.5.11): число — касса продаёт отдельные штуки по ней; null или
  // 0 — своей цены нет, штука стоит цена упаковки / штук в упаковке (common/piece.ts)
  @IsOptional() @IsNumber() @Min(0) piecePrice?: number | null
  @IsOptional() @IsInt() @Min(0) stock?: number
  @IsOptional() @IsInt() @Min(0) minStock?: number
  @IsOptional() @IsString() unit?: string
  // Сверху — столько же, сколько принимает обмен с кассами (sync/payload.ts): чек с
  // товаром, у которого штук в упаковке больше, касса прислала бы — и получила бы отказ.
  // У дробного товара — граммов: бочка 200 л — это 200 000 (1.5.12)
  @IsOptional() @IsInt() @Min(1) @Max(MAX_UPP) unitsPerPack?: number // штук в упаковке
  @IsOptional() @IsInt() @Min(0) looseUnits?: number // штук во вскрытой упаковке
  @IsOptional() @IsString() dosage?: string // дозировка
  @IsOptional() @IsString() expiryDate?: string // срок годности (ISO-дата или пусто)
  @IsOptional() @IsArray() @IsString({ each: true }) analogIds?: string[] // аналоги (id товаров)
  // Тип товара названием (медицинский, продукты…). Пусто — не выбран
  @IsOptional() @IsString() @MaxLength(40) type?: string
  // Сырьё/полуфабрикат (1.8.5): false — товар не для прямой продажи, в кассе его нет
  @IsOptional() @IsBoolean() forSale?: boolean
  // Когда списывается сырьё по техкарте (1.8.33): 'sale' — при продаже, 'production' — при выпуске
  @IsOptional() @IsIn(['sale', 'production']) recipeMode?: string
  // Состав товара (1.8.5): [{ ingredientId, units }] — из каких товаров он собирается.
  // Содержимое строк сервер нормализует сам (common/recipe.ts), поэтому глубоко не валидируем
  @IsOptional() @IsArray() recipe?: any[]
  // Окно знает упаковку дробного товара (мешок 50 кг, 1.5.12). Прежние окна её не знали и у
  // весового товара всегда присылали «1 кг в упаковке» и остаток килограммами — по такой
  // правке сервер сохраняет мешок, а остаток пересчитывает (products.service, productData)
  @IsOptional() @IsBoolean() drobPack?: boolean
  // Фото: сжатый кадр data:image/…;base64 или пустая строка «фото убрали».
  // Предел длины согласован с клиентом (lib/foto.js) — крупнее сюда не присылают
  @IsOptional() @IsString() @MaxLength(200_000) @Matches(/^$|^data:image\/(jpeg|png|webp);base64,/) image?: string
}

export class UpdateProductDto {
  @IsOptional() @IsString() name?: string
  @IsOptional() @IsString() barcode?: string
  @IsOptional() @IsString() category?: string
  // Отрицательная цена молча ломает всю денежную часть: такой товар уводит
  // в минус выручку, прибыль и стоимость склада
  @IsOptional() @IsNumber() @Min(0) cost?: number
  @IsOptional() @IsNumber() @Min(0) price?: number
  // Розничная цена В ДОЛЛАРАХ (1.8.37): больше нуля — товар продаётся за доллары и в кассе,
  // и в накладной идёт по курсу; null или 0 — долларовой цены нет, товар обычный сомониевый
  @IsOptional() @IsNumber() @Min(0) priceUsd?: number | null
  @IsOptional() @IsNumber() @Min(0) piecePrice?: number | null
  @IsOptional() @IsInt() @Min(0) stock?: number
  @IsOptional() @IsInt() @Min(0) minStock?: number
  @IsOptional() @IsString() unit?: string
  @IsOptional() @IsInt() @Min(1) @Max(MAX_UPP) unitsPerPack?: number
  @IsOptional() @IsInt() @Min(0) looseUnits?: number
  @IsOptional() @IsString() dosage?: string
  @IsOptional() @IsString() expiryDate?: string
  @IsOptional() @IsArray() @IsString({ each: true }) analogIds?: string[]
  @IsOptional() @IsString() @MaxLength(40) type?: string
  // Сырьё/полуфабрикат (1.8.5): false — товар не для прямой продажи, в кассе его нет
  @IsOptional() @IsBoolean() forSale?: boolean
  // Когда списывается сырьё по техкарте (1.8.33): 'sale' — при продаже, 'production' — при выпуске
  @IsOptional() @IsIn(['sale', 'production']) recipeMode?: string
  // Состав товара (1.8.5): [{ ingredientId, units }]. Нормализуется на сервере (common/recipe.ts)
  @IsOptional() @IsArray() recipe?: any[]
  // Окно знает упаковку дробного товара (мешок 50 кг, 1.5.12). Прежние окна её не знали и у
  // весового товара всегда присылали «1 кг в упаковке» и остаток килограммами — по такой
  // правке сервер сохраняет мешок, а остаток пересчитывает (products.service, productData)
  @IsOptional() @IsBoolean() drobPack?: boolean
  // Сменили упаковку дробного товара (килограмм → мешок 50 кг), а прежние цены были за прежнюю
  // упаковку: карточка уже пересчитала свои цены, сервер так же переводит цены партий
  // (scale). keep — цены уже были за новую упаковку, числа остаются (products.service)
  @IsOptional() @IsIn(['scale', 'keep']) repack?: 'scale' | 'keep'
  // Фото: как при создании. Поле, забытое здесь, сервер выбрасывает МОЛЧА
  // (whitelist) — «товар обновлён», а фото пропало. Паритет полей создания и
  // правки прибит тестом products/dto.spec.ts
  @IsOptional() @IsString() @MaxLength(200_000) @Matches(/^$|^data:image\/(jpeg|png|webp);base64,/) image?: string
}

// Объединить дубль с основной карточкой (into — номер основной)
export class MergeProductDto {
  @IsString() @MaxLength(64) into: string
}
