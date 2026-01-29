import { IsEmail, IsNotEmpty, MinLength, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateAuthDto {
    @IsEmail()
    email: string;

    @IsNotEmpty()
    @MinLength(6)
    @MaxLength(72)
    password: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    @MinLength(2)
    name?: string;
}
