import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { detectarMimeComprobante } from '../common/utils/image-magic.util';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUserPayload } from '../common/types/auth-user.payload';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { CreateExpenseWithReceiptDto } from './dto/create-expense-with-receipt.dto';
import { CreateProfileMemberDto } from './dto/create-profile-member.dto';
import { CreateProfileDto } from './dto/create-profile.dto';
import { DeleteExpensesDto } from './dto/delete-expenses.dto';
import { MarkExpensesPaidDto } from './dto/mark-expenses-paid.dto';
import { PatchExpenseDto } from './dto/patch-expense.dto';
import { UpdateExpenseFieldsDto } from './dto/update-expense-fields.dto';
import { ReplaceCategoriesDto } from './dto/replace-categories.dto';
import { SubmitOcrFeedbackDto } from './dto/submit-ocr-feedback.dto';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { MonthRolloverDto } from './dto/month-rollover.dto';
import { CreateIncomeDto } from './dto/create-income.dto';
import { DeleteIncomesDto } from './dto/delete-income.dto';
import { MeService } from './me.service';
import { ExpenseWriteService } from './expense-write.service';
import { IncomeWriteService } from './income-write.service';

@Controller('me')
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly expenseWrite: ExpenseWriteService,
    private readonly incomeWrite: IncomeWriteService,
  ) {}

  @Get()
  getState(@CurrentUser() user: AuthUserPayload) {
    return this.me.getState(user);
  }

  @Put('preferences')
  updatePreferences(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.me.updatePreferences(user, dto);
  }

  @Post('month-rollover')
  rolloverMonth(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: MonthRolloverDto,
  ) {
    return this.me.rolloverMonth(user, dto);
  }

  @Put('categories')
  replaceCategories(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: ReplaceCategoriesDto,
  ) {
    return this.me.replaceCategories(user, dto);
  }

  @Get('history/months')
  listExpenseHistoryMonths(@CurrentUser() user: AuthUserPayload) {
    return this.me.listExpenseHistoryMonths(user);
  }

  @Get('history/months/:ym')
  listExpenseHistoryForMonth(
    @CurrentUser() user: AuthUserPayload,
    @Param('ym') ym: string,
  ) {
    return this.me.listExpenseHistoryForMonth(user, ym);
  }

  @Post('ocr-feedback')
  @HttpCode(HttpStatus.CREATED)
  submitOcrFeedback(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: SubmitOcrFeedbackDto,
  ): Promise<{ id: string }> {
    return this.me.submitOcrFeedback(user, dto);
  }

  @Get('profiles')
  listProfiles(@CurrentUser() user: AuthUserPayload) {
    return this.me.listProfiles(user);
  }

  @Post('profiles')
  createProfile(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateProfileDto,
  ) {
    return this.me.createProfile(user, dto);
  }

  @Delete('profiles/:id')
  deleteProfile(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.me.deleteProfile(user, id);
  }

  @Get('profiles/:id/members')
  listProfileMembers(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.me.listProfileMembers(user, id);
  }

  @Post('profiles/:id/members')
  createProfileMember(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateProfileMemberDto,
  ) {
    return this.me.createProfileMember(user, id, dto);
  }

  @Delete('profiles/:profileId/members/:memberId')
  deleteProfileMember(
    @CurrentUser() user: AuthUserPayload,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
  ) {
    return this.me.deleteProfileMember(user, profileId, memberId);
  }

  @Get('expenses')
  listExpenses(@CurrentUser() user: AuthUserPayload) {
    return this.me.listExpenses(user);
  }

  @Post('expenses')
  async createExpense(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateExpenseDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { expense, replayed } = await this.expenseWrite.createExpense(
      user,
      dto,
      idempotencyKey,
    );
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return expense;
  }

  @Post('expenses/with-receipt')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 }, // 5MB — el front valida ≤5MB
    }),
  )
  async createExpenseWithReceipt(
    @CurrentUser() user: AuthUserPayload,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: CreateExpenseWithReceiptDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!file) throw new BadRequestException('Se requiere imagen');
    // El mimetype de Multer lo declara el cliente; solo confiamos en magic bytes.
    const receiptMime = detectarMimeComprobante(file.buffer);
    if (!receiptMime) {
      throw new BadRequestException('Solo se aceptan JPG, PNG o WebP');
    }
    const { expense, replayed } =
      await this.expenseWrite.createExpenseWithReceipt(
        user,
        dto,
        file.buffer,
        idempotencyKey,
      );
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return expense;
  }

  @Get('expenses/:id/receipt')
  async getExpenseReceipt(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const { buffer, mime } = await this.me.getExpenseReceipt(user, id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  }

  @Post('expenses/mark-paid')
  markExpensesPaid(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: MarkExpensesPaidDto,
  ) {
    return this.me.markExpensesPaid(user, dto);
  }

  @Post('expenses/delete-many')
  deleteExpenses(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: DeleteExpensesDto,
  ) {
    return this.me.deleteExpenses(user, dto);
  }

  @Patch('expenses/:id')
  patchExpense(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PatchExpenseDto,
  ) {
    return this.me.patchExpense(user, id, dto);
  }

  @Patch('expenses/:id/fields')
  updateExpenseFields(
    @CurrentUser() user: AuthUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseFieldsDto,
  ) {
    return this.expenseWrite.updateExpenseFields(user, id, dto);
  }

  @Get('income-sources')
  listIncomeSources(@CurrentUser() user: AuthUserPayload) {
    return this.me.listIncomeSources(user);
  }

  @Get('incomes')
  listIncomes(@CurrentUser() user: AuthUserPayload) {
    return this.me.listIncomes(user);
  }

  @Post('incomes')
  createIncome(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateIncomeDto,
  ) {
    return this.incomeWrite.createIncome(user, dto);
  }

  @Post('incomes/delete-many')
  deleteIncomes(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: DeleteIncomesDto,
  ) {
    return this.me.deleteIncomes(user, dto);
  }
}
