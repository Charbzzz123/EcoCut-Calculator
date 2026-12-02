import { Module } from '@nestjs/common';
import { CommunicationsController } from './communications.controller';
import { CommunicationsRepository } from './communications.repository';
import { CommunicationsService } from './communications.service';
import { CommunicationsChatsService } from './chats/communications-chats.service';
import { CommunicationsChatsRepository } from './chats/communications-chats.repository';
import { QuoApiGuardrailsService } from './chats/quo-api-guardrails.service';
import { QuoChatClientService } from './chats/quo-chat-client.service';
import { EMAIL_PROVIDER } from './providers/email-provider';
import { HostingerEmailProvider } from './providers/hostinger-email.provider';
import { QuoSmsProvider } from './providers/quo-sms.provider';
import { SMS_PROVIDER } from './providers/sms-provider';

@Module({
  controllers: [CommunicationsController],
  providers: [
    CommunicationsRepository,
    CommunicationsService,
    CommunicationsChatsService,
    CommunicationsChatsRepository,
    QuoApiGuardrailsService,
    QuoChatClientService,
    { provide: EMAIL_PROVIDER, useClass: HostingerEmailProvider },
    { provide: SMS_PROVIDER, useClass: QuoSmsProvider },
  ],
  exports: [CommunicationsChatsService],
})
export class CommunicationsModule {}
