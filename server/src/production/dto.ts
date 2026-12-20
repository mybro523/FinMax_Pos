import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator'

// ── Выпуск продукции (1.8.33) ──
// Один выпуск — один товар. Сколько сырья уйдёт, сервер считает сам по техкарте:
// присылать состав не надо (и нельзя — иначе касса могла бы списать не то).
export class CreateProductionDto {
  // id документа и ключ повтора — их присылает касса, работавшая без связи
  @IsOptional() @IsString() id?: string
  @IsOptional() @IsString() clientId?: string
  @IsString() productId: string
  @IsInt() @Min(1) units: number // сколько ШТУК выпускаем (у дробного — тысячных)
  @IsOptional() @IsIn(['sklad', 'shop']) src?: string // откуда брать сырьё
  @IsOptional() @IsString() expiryDate?: string // срок годности выпущенной партии
  @IsOptional() @IsString() note?: string
  @IsOptional() @IsString() date?: string
  // Кто изготовил (1.8.47): сотрудник из списка или имя, вписанное руками
  @IsOptional() @IsString() @MaxLength(64) madeById?: string
  @IsOptional() @IsString() @MaxLength(120) madeByName?: string
}
