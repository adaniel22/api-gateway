import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import type { Request } from 'express';
import { firstValueFrom } from 'rxjs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('api/orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  private readonly logger = new Logger(OrdersController.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  findAll(@Req() req: Request): Promise<unknown> {
    return this.forward(req, 'GET', '/orders');
  }

  // Statikus útvonal: egy későbbi GET ':id' elé kell kerülnie.
  @Get('my')
  findMine(@Req() req: Request): Promise<unknown> {
    return this.forward(req, 'GET', '/orders/my');
  }

  @Post()
  create(@Req() req: Request, @Body() body: unknown): Promise<unknown> {
    return this.forward(req, 'POST', '/orders', body);
  }

  @Patch(':id/status')
  updateStatus(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.forward(req, 'PATCH', `/orders/${id}/status`, body);
  }

  /**
   * Továbbítja a kérést az order-service-nek a kliens Authorization
   * fejlécével, és a downstream hibát a kliens felé biztonságos
   * HttpException-ként adja vissza.
   */
  private async forward(
    req: Request,
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const orderUrl = this.config.get<string>('ORDER_SERVICE_URL');
    const authHeader = req.headers['authorization'];

    try {
      const response = await firstValueFrom(
        this.httpService.request<unknown>({
          method,
          url: `${orderUrl}${path}`,
          data: body,
          headers: { Authorization: authHeader ?? '' },
        }),
      );
      return response.data;
    } catch (error) {
      throw this.toHttpException(error, method, path);
    }
  }

  private toHttpException(
    error: unknown,
    method: string,
    path: string,
  ): HttpException {
    if (isAxiosError(error) && error.response) {
      const status = error.response.status;
      const message = this.extractMessage(error.response.data, status);
      return new HttpException({ statusCode: status, message }, status);
    }

    // Nincs válasz: a szolgáltatás nem elérhető. A részleteket csak
    // naplózzuk, a kliens nem kap belső URL-t vagy stack trace-t.
    this.logger.error(
      `Order-service nem elérhető (${method} ${path}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return new HttpException(
      {
        statusCode: HttpStatus.BAD_GATEWAY,
        message: 'A rendelési szolgáltatás jelenleg nem elérhető',
      },
      HttpStatus.BAD_GATEWAY,
    );
  }

  /**
   * 4xx esetén csak a downstream válasz `message` mezőjét adja tovább (szöveg
   * vagy szövegtömb, pl. validációs hibák). 5xx esetén és minden más formánál
   * általános üzenet megy, hogy belső részlet ne szivárogjon ki.
   */
  private extractMessage(data: unknown, status: number): string | string[] {
    if (status >= 500) {
      return 'Belső hiba a rendelési szolgáltatásban';
    }
    if (data && typeof data === 'object' && 'message' in data) {
      const { message } = data;
      if (typeof message === 'string') {
        return message;
      }
      if (
        Array.isArray(message) &&
        message.every((item) => typeof item === 'string')
      ) {
        return message;
      }
    }
    return 'Hiba a kérés feldolgozásakor';
  }
}
